import {
  type ArgumentsHost,
  Catch,
  ForbiddenException,
  HttpStatus,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { AuthorizationError } from '@nestjs/authorization';

/** HU27-E2: el texto exacto del backlog. */
export const MENSAJE_SIN_PERMISO = 'No tiene permisos para esta función';

/**
 * `@nestjs/authorization` niega con un 403 cuyo mensaje es `Forbidden`, en
 * inglés. HU27-E2 pide que el servicio responda *"No tiene permisos para esta
 * función"*: este filtro cambia solo ese texto, y solo cuando quien negó fue
 * una política. Cualquier otro 403 sale como lo lanzó su autor.
 */
@Catch(ForbiddenException)
export class AccesoDenegadoFilter extends BaseExceptionFilter {
  override catch(excepcion: ForbiddenException, host: ArgumentsHost): void {
    if (!(excepcion.cause instanceof AuthorizationError)) {
      super.catch(excepcion, host);
      return;
    }
    super.catch(
      new ForbiddenException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          message: MENSAJE_SIN_PERMISO,
          error: 'Forbidden',
        },
        { cause: excepcion.cause },
      ),
      host,
    );
  }
}
