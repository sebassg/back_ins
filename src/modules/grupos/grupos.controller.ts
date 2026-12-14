import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { IdONoEncontradoPipe } from '../../common/id-o-no-encontrado.pipe.js';
import { RolPolicy } from '../auth/policies/rol.policy.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import {
  asignarDocenteSchema,
  cambiarHorarioSchema,
  crearGrupoSchema,
  editarGrupoSchema,
  type AsignarDocenteDto,
  type CambiarHorarioDto,
  type CrearGrupoDto,
  type EditarGrupoDto,
} from './dto/grupo.dto.js';
import type { GrupoDetalle, GrupoResumen } from './grupo.types.js';
import { GruposService, MENSAJE_NO_ENCONTRADO } from './grupos.service.js';

const idGrupo = new IdONoEncontradoPipe(MENSAJE_NO_ENCONTRADO);

/**
 * Grupos: HU36 (crear), HU37 (consultar), HU38 (editar) y HU32
 * (docente titular). El listado también alimenta el selector de grupo del
 * registro de estudiantes (HU01-E1).
 */
@Controller('grupos')
export class GruposController {
  constructor(private readonly grupos: GruposService) {}

  /** HU37-E1: todos los grupos; HU37-E4: la docente, solo los suyos. */
  @Can(RolPolicy, 'personal')
  @Get()
  listar(@CurrentUser() actor: UsuarioAutenticado): Promise<GrupoResumen[]> {
    return this.grupos.listar(actor);
  }

  /** HU36-E1: crea el grupo con su horario semanal y, si se eligió, su titular. */
  @Can(RolPolicy, 'administrativo')
  @Post()
  crear(
    @Body({ schema: crearGrupoSchema }) dto: CrearGrupoDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<GrupoDetalle> {
    return this.grupos.crear(dto, actor, ip);
  }

  /** HU37-E2: el detalle; HU37-E4: la docente, solo de sus grupos. */
  @Can(RolPolicy, 'personal')
  @Get(':id')
  detalle(
    @Param('id', idGrupo) id: string,
    @CurrentUser() actor: UsuarioAutenticado,
  ): Promise<GrupoDetalle> {
    return this.grupos.detalle(id, actor);
  }

  /** HU38-E1: corrige el nombre. */
  @Can(RolPolicy, 'administrativo')
  @Patch(':id')
  renombrar(
    @Param('id', idGrupo) id: string,
    @Body({ schema: editarGrupoSchema }) dto: EditarGrupoDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<GrupoDetalle> {
    return this.grupos.renombrar(id, dto, actor, ip);
  }

  /** HU38-E2: el horario semanal nuevo, que rige desde mañana (RN-S56). */
  @Can(RolPolicy, 'administrativo')
  @Put(':id/horario')
  cambiarHorario(
    @Param('id', idGrupo) id: string,
    @Body({ schema: cambiarHorarioSchema }) dto: CambiarHorarioDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<GrupoDetalle> {
    return this.grupos.cambiarHorario(id, dto, actor, ip);
  }

  /** HU32-E1: asigna la titular; HU32-E3: o la releva. */
  @Can(RolPolicy, 'administrativo')
  @Patch(':id/docente')
  asignarDocente(
    @Param('id', idGrupo) id: string,
    @Body({ schema: asignarDocenteSchema }) dto: AsignarDocenteDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<GrupoDetalle> {
    return this.grupos.asignarDocente(id, dto, actor, ip);
  }
}
