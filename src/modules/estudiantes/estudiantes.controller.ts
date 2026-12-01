import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { RolPolicy } from '../auth/policies/rol.policy.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import {
  type ActualizarAcudienteDto,
  actualizarAcudienteSchema,
  type ActualizarEstudianteDto,
  actualizarEstudianteSchema,
  type BuscarEstudiantesDto,
  buscarEstudiantesSchema,
  type RegistrarEstudianteDto,
  registrarEstudianteSchema,
} from './dto/estudiante.dto.js';
import type {
  EstudianteRegistrado,
  FichaEstudiante,
  ResumenEstudiante,
} from './estudiante.types.js';
import { EstudiantesService } from './estudiantes.service.js';
import { UuidONoEncontradoPipe } from '../../common/uuid-o-no-encontrado.pipe.js';

/**
 * HU02-E3: un identificador mal formado responde lo mismo que uno inexistente.
 * Los mensajes son los del servicio para el caso «no existe».
 */
const estudianteNoEncontrado = new UuidONoEncontradoPipe(
  'Estudiante no encontrado',
);
const acudienteNoVinculado = new UuidONoEncontradoPipe(
  'Ese acudiente no está vinculado con el estudiante',
);

/**
 * EP01: gestión de estudiantes y de su acudiente titular. Todo el módulo es
 * del personal administrativo (HU27-E2): los guards son globales y niegan por
 * omisión, así que cada ruta declara su política.
 */
@Can(RolPolicy, 'administrativo')
@Controller('estudiantes')
export class EstudiantesController {
  constructor(private readonly estudiantes: EstudiantesService) {}

  /** HU01-E1: registra al menor y su acudiente titular; la autorización de datos es HU01-E7. */
  @Post()
  registrar(
    @Body({ schema: registrarEstudianteSchema }) dto: RegistrarEstudianteDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<EstudianteRegistrado> {
    return this.estudiantes.registrar(dto, actor, ip);
  }

  /** HU02-E1: busca por nombre o documento. */
  @Get()
  buscar(
    @Query({ schema: buscarEstudiantesSchema }) filtros: BuscarEstudiantesDto,
  ): Promise<{ total: number; estudiantes: ResumenEstudiante[] }> {
    return this.estudiantes.buscar(filtros);
  }

  /** HU02-E2: la ficha del estudiante. */
  @Get(':uuid')
  ficha(
    @Param('uuid', estudianteNoEncontrado) uuid: string,
  ): Promise<FichaEstudiante> {
    return this.estudiantes.ficha(uuid);
  }

  /** HU03-E1: cambia la ficha; queda la fecha y el usuario del cambio. */
  @Patch(':uuid')
  actualizar(
    @Param('uuid', estudianteNoEncontrado) uuid: string,
    @Body({ schema: actualizarEstudianteSchema }) dto: ActualizarEstudianteDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<FichaEstudiante> {
    return this.estudiantes.actualizar(uuid, dto, actor, ip);
  }

  /** HU03-E2: datos de contacto del acudiente y estado de su vínculo. */
  @Patch(':uuid/acudientes/:uuidAcudiente')
  actualizarAcudiente(
    @Param('uuid', estudianteNoEncontrado) uuid: string,
    @Param('uuidAcudiente', acudienteNoVinculado) acudiente: string,
    @Body({ schema: actualizarAcudienteSchema }) dto: ActualizarAcudienteDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<FichaEstudiante> {
    return this.estudiantes.actualizarAcudiente(
      uuid,
      acudiente,
      dto,
      actor,
      ip,
    );
  }
}
