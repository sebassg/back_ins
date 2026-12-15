import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MENSAJE_SIN_PERMISO } from '../../common/acceso-denegado.filter.js';
import { ConflictoDeRegistro, conflicto } from '../../common/conflicto.js';
import { hoyLocal } from '../../common/fecha-local.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import { UsuariosRepository } from '../usuarios/usuarios.repository.js';
import type {
  AsignarDocenteDto,
  CambiarHorarioDto,
  CrearGrupoDto,
  EditarGrupoDto,
} from './dto/grupo.dto.js';
import type { DiaDeClase, GrupoDetalle, GrupoResumen } from './grupo.types.js';
import { CambiosHoraRepository } from './cambios-hora.repository.js';
import { GruposRepository, type FilaGrupo } from './grupos.repository.js';
import {
  horaDeReferencia,
  mismoHorario,
  ordenar,
  resumirHorario,
} from './horario.js';

export const MENSAJE_NO_ENCONTRADO = 'El grupo seleccionado no existe';
export const MENSAJE_TITULAR =
  'La titular de un grupo debe ser una cuenta docente activa';

type DiaRecibido = CrearGrupoDto['horario'][number];

/**
 * HU36 (crear), HU37 (consultar), HU38 (editar) y HU32 (docente titular).
 * Todo cambio deja fecha y autor en `auditoria` (RN-S17), que es también el
 * historial del grupo (HU38-E5).
 */
@Injectable()
export class GruposService {
  constructor(
    private readonly grupos: GruposRepository,
    private readonly usuarios: UsuariosRepository,
    private readonly auditoria: AuditoriaService,
    private readonly cambios: CambiosHoraRepository,
  ) {}

  /** La fecha local de hoy; las pruebas la fijan con `vi.spyOn`. */
  hoy(): string {
    return hoyLocal();
  }

  /**
   * HU37-E1: el personal administrativo ve todos los grupos. HU37-E4: la
   * docente, solo aquellos de los que es titular.
   */
  async listar(actor: UsuarioAutenticado): Promise<GrupoResumen[]> {
    const docenteId =
      actor.rol === 'DOCENTE' ? await this.idDe(actor) : undefined;
    const filas = await this.grupos.listar(docenteId);
    const horarios = await this.grupos.horariosEn(
      filas.map((f) => f.id),
      this.hoy(),
    );
    return filas.map((fila) => this.resumen(fila, horarios.get(fila.id) ?? []));
  }

  /**
   * HU37-E2: el detalle con horario, titular, estudiantes activos e historial.
   * HU37-E4: la docente solo abre los grupos de los que es titular.
   */
  async detalle(id: string, actor: UsuarioAutenticado): Promise<GrupoDetalle> {
    const fila = await this.existente(id);
    if (
      actor.rol === 'DOCENTE' &&
      fila.docenteId !== (await this.idDe(actor))
    ) {
      throw new ForbiddenException(MENSAJE_SIN_PERMISO);
    }
    const hoy = this.hoy();
    const [horarios, programado, proximosCambios, listaEstudiantes, historial] =
      await Promise.all([
        this.grupos.horariosEn([id], hoy),
        this.grupos.horarioProgramado(id, hoy),
        this.cambios.proximos(id, hoy),
        this.grupos.estudiantesActivos(id),
        this.grupos.historial(id),
      ]);
    return {
      ...this.resumen(fila, horarios.get(id) ?? []),
      horarioProgramado: programado,
      proximosCambios,
      listaEstudiantes,
      historial,
    };
  }

  /**
   * HU36-E1: crea el grupo con su horario vigente desde hoy y, si se eligió,
   * su titular. HU36-E2: el nombre no se repite. HU36-E3: el horario está
   * completo.
   */
  async crear(
    dto: CrearGrupoDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<GrupoDetalle> {
    const horario = this.horarioCompleto(dto.horario);
    if (await this.grupos.nombreEnUso(dto.nombre)) {
      throw conflicto('nombre', 'Ya hay un grupo con ese nombre');
    }
    const docenteId = dto.docenteUuid
      ? await this.docenteActiva(dto.docenteUuid)
      : null;
    const actorId = await this.idDe(actor);

    const id = await this.traducirConflicto(() =>
      this.grupos.crear({
        nombre: dto.nombre,
        horario,
        horaReferencia: horaDeReferencia(horario),
        docenteId,
        actorId,
        hoy: this.hoy(),
      }),
    );

    await this.auditoria.registrar({
      accion: 'GRUPO_CREADO',
      usuarioId: actorId,
      rol: actor.rol,
      entidad: 'grupo',
      entidadId: id,
      detalle: { nombre: dto.nombre, horario: resumirHorario(horario) },
      ip,
    });
    if (docenteId) {
      await this.registrarTitular(
        id,
        null,
        dto.docenteUuid!,
        actor,
        actorId,
        ip,
      );
    }
    return this.detalle(id, actor);
  }

  /** HU38-E1: corrige el nombre, que sigue siendo único (HU36-E2). */
  async renombrar(
    id: string,
    dto: EditarGrupoDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<GrupoDetalle> {
    const fila = await this.existente(id);
    if (fila.nombre !== dto.nombre) {
      if (await this.grupos.nombreEnUso(dto.nombre, id)) {
        throw conflicto('nombre', 'Ya hay un grupo con ese nombre');
      }
      await this.traducirConflicto(() => this.grupos.renombrar(id, dto.nombre));
      await this.auditoria.registrar({
        accion: 'GRUPO_ACTUALIZADO',
        usuarioId: await this.idDe(actor),
        rol: actor.rol,
        entidad: 'grupo',
        entidadId: id,
        detalle: { campo: 'nombre', anterior: fila.nombre, nuevo: dto.nombre },
        ip,
      });
    }
    return this.detalle(id, actor);
  }

  /**
   * HU38-E2: el horario nuevo rige desde mañana; hoy y los días pasados
   * conservan su hora (RN-S56). Los cambios puntuales de HU23, cuando
   * existan, se respetan porque prevalecen sobre el horario semanal (RN-S54).
   */
  async cambiarHorario(
    id: string,
    dto: CambiarHorarioDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<GrupoDetalle> {
    const horario = this.horarioCompleto(dto.horario);
    await this.existente(id);
    const hoy = this.hoy();
    const actual = (await this.grupos.horariosEn([id], hoy)).get(id) ?? [];
    const programado = await this.grupos.horarioProgramado(id, hoy);
    if (mismoHorario(programado?.horario ?? actual, horario)) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Ese ya es el horario del grupo',
        campo: 'horario',
      });
    }
    const actorId = await this.idDe(actor);
    const desde = await this.grupos.cambiarHorario(
      id,
      horario,
      horaDeReferencia(horario),
      hoy,
      actorId,
    );
    await this.auditoria.registrar({
      accion: 'HORARIO_GRUPO_ACTUALIZADO',
      usuarioId: actorId,
      rol: actor.rol,
      entidad: 'grupo',
      entidadId: id,
      detalle: {
        anterior: resumirHorario(actual),
        nuevo: resumirHorario(horario),
        vigenteDesde: desde,
      },
      ip,
    });
    return this.detalle(id, actor);
  }

  /**
   * HU32-E1: asigna la titular. HU32-E2: solo una cuenta docente activa.
   * HU32-E3: un relevo reemplaza a la anterior y queda en el historial; lo
   * que la anterior registró sigue a su nombre (RN-S42).
   */
  async asignarDocente(
    id: string,
    dto: AsignarDocenteDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<GrupoDetalle> {
    const fila = await this.existente(id);
    const docenteId = await this.docenteActiva(dto.docenteUuid);
    if (fila.docenteId !== docenteId) {
      await this.grupos.asignarDocente(id, docenteId);
      await this.registrarTitular(
        id,
        fila.docente?.uuid ?? null,
        dto.docenteUuid,
        actor,
        await this.idDe(actor),
        ip,
      );
    }
    return this.detalle(id, actor);
  }

  /**
   * HU36-E3, RN-S55: cada día marcado lleva su hora. Los días sin hora se
   * señalan todos a la vez, para que el formulario marque cada uno.
   */
  private horarioCompleto(horario: DiaRecibido[]): DiaDeClase[] {
    const sinHora = horario.filter((d) => !d.hora).map((d) => d.dia);
    if (sinHora.length > 0) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Indica la hora de salida del día',
        campo: 'horario',
        dias: sinHora,
      });
    }
    return ordenar(horario.map(({ dia, hora }) => ({ dia, hora: hora! })));
  }

  /** HU32-E2: la cuenta existe, es DOCENTE y está activa. */
  private async docenteActiva(uuid: string): Promise<string> {
    const cuenta = await this.usuarios.buscarEstado(uuid);
    if (!cuenta || cuenta.rol !== 'DOCENTE' || cuenta.estado !== 'ACTIVO') {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        message: MENSAJE_TITULAR,
        campo: 'docenteUuid',
      });
    }
    return cuenta.id;
  }

  private registrarTitular(
    grupoId: string,
    anterior: string | null,
    nueva: string,
    actor: UsuarioAutenticado,
    actorId: string,
    ip?: string,
  ): Promise<void> {
    return this.auditoria.registrar({
      accion: 'GRUPO_DOCENTE_ASIGNADA',
      usuarioId: actorId,
      rol: actor.rol,
      entidad: 'grupo',
      entidadId: grupoId,
      detalle: { anterior, nueva },
      ip,
    });
  }

  private async existente(id: string): Promise<FilaGrupo> {
    const fila = await this.grupos.buscar(id);
    if (!fila) {
      throw new NotFoundException(MENSAJE_NO_ENCONTRADO);
    }
    return fila;
  }

  private async idDe(actor: UsuarioAutenticado): Promise<string> {
    const cuenta = await this.usuarios.buscarEstado(actor.uuid);
    if (!cuenta) {
      throw new NotFoundException('Usuario no encontrado');
    }
    return cuenta.id;
  }

  /** La carrera entre dos guardados con el mismo nombre la decide el índice único. */
  private async traducirConflicto<T>(escribir: () => Promise<T>): Promise<T> {
    try {
      return await escribir();
    } catch (error) {
      if (error instanceof ConflictoDeRegistro) {
        throw conflicto(error.campo, error.message);
      }
      throw error;
    }
  }

  private resumen(fila: FilaGrupo, horario: DiaDeClase[]): GrupoResumen {
    return {
      id: fila.id,
      nombre: fila.nombre,
      jornada: fila.jornada,
      horaSalida: fila.horaSalida,
      horario,
      horarioResumido: resumirHorario(horario),
      docente: fila.docente,
      estudiantes: fila.estudiantes,
    };
  }
}
