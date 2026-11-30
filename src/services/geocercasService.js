import { apiJson } from './api.js'

// Áreas y zonas activas con su polígono GeoJSON (null si aún no tienen)
export const obtenerMapa = () => apiJson('/geocercas/mapa')

const enviar = (method, path, body) =>
  apiJson(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })

// Quién edita las geocercas (dibujar, editar, ordenar y desactivar): el Backend lo vuelve a validar
export const ROLES_EDICION_GEOCERCAS = ['JEFE_TURNO', 'ADMIN']
export const editaGeocercas = (sesion) => ROLES_EDICION_GEOCERCAS.includes(sesion?.rol)

// Solo ROLES_EDICION_GEOCERCAS. datos: { nombre, descripcion, poligono } y, en áreas, { codigo, icono } (en edición, solo lo que cambia)
export const crearArea = (datos) => enviar('POST', '/geocercas/areas', datos)
export const editarArea = (idArea, cambios) => enviar('PATCH', `/geocercas/areas/${idArea}`, cambios)
// Todas las áreas activas, en el orden en que deben listarse
export const reordenarAreas = (idsAreas) => enviar('PUT', '/geocercas/areas/orden', { idsAreas })
export const desactivarArea = (idArea) => enviar('DELETE', `/geocercas/areas/${idArea}`)
export const crearZona = (idArea, datos) => enviar('POST', `/geocercas/areas/${idArea}/zonas`, datos)
export const editarZona = (idZona, cambios) => enviar('PATCH', `/geocercas/zonas/${idZona}`, cambios)
export const desactivarZona = (idZona) => enviar('DELETE', `/geocercas/zonas/${idZona}`)
