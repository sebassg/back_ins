import { z } from 'zod';

/**
 * Documento de identidad: el usuario de inicio de sesión (HU12-E1). Los
 * mensajes son los de la tabla «Formulario de ingreso» de HU12.
 */
const numeroDocumento = z
  .string({ error: 'Escribe tu documento o usuario' })
  .trim()
  .min(1, 'Escribe tu documento o usuario')
  .min(3, 'Revisa el documento: debe tener entre 3 y 20 caracteres')
  .max(20, 'Revisa el documento: debe tener entre 3 y 20 caracteres');

/**
 * Contraseña que la persona define al activar o restablecer. El tope de
 * 128 caracteres queda muy por debajo del límite de 4 KiB de PasswordHasher.
 */
const contrasenaNueva = z
  .string({ error: 'La contraseña debe tener al menos 8 caracteres' })
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(128, 'La contraseña no puede superar 128 caracteres');

// HU12-E8 / HU33-E3: un enlace que falta o no tiene forma es un enlace que no sirve.
const tokenEnlace = z
  .string({ error: 'El enlace no es válido o ya venció' })
  .min(1, 'El enlace no es válido o ya venció')
  .max(512, 'El enlace no es válido o ya venció');
const refreshToken = z
  .string({ error: 'La sesión no es válida' })
  .min(1, 'La sesión no es válida')
  .max(512, 'La sesión no es válida');

export const iniciarSesionSchema = z.object({
  numeroDocumento,
  // Al iniciar sesión no se validan las reglas de la contraseña: cualquier
  // rechazo distinto al genérico revelaría información (HU12-E2).
  contrasena: z
    .string({ error: 'Escribe tu contraseña' })
    .min(1, 'Escribe tu contraseña')
    .max(128, 'La contraseña no puede superar 128 caracteres'),
});
export type IniciarSesionDto = z.infer<typeof iniciarSesionSchema>;

export const refreshTokenSchema = z.object({ refreshToken });
export type RefreshTokenDto = z.infer<typeof refreshTokenSchema>;

export const documentoSchema = z.object({ numeroDocumento });
export type DocumentoDto = z.infer<typeof documentoSchema>;

export const fijarContrasenaSchema = z.object({
  token: tokenEnlace,
  contrasena: contrasenaNueva,
});
export type FijarContrasenaDto = z.infer<typeof fijarContrasenaSchema>;
