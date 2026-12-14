import { createBrowserRouter, Navigate } from 'react-router-dom'
import SkeletonMapa from './components/SkeletonMapa/SkeletonMapa.jsx'
import MainLayout from './components/MainLayout/MainLayout.jsx'
import RequireAuth from './components/RequireAuth/RequireAuth.jsx'
import Admin from './pages/Admin/Admin.jsx'
import AdminVersionesApp from './pages/AdminVersionesApp/AdminVersionesApp.jsx'
import AdminComandosGps from './pages/AdminComandosGps/AdminComandosGps.jsx'
import Dashboards from './pages/Dashboards/Dashboards.jsx'
import Alertas from './pages/Alertas/Alertas.jsx'
import ErrorPage from './pages/ErrorPage/ErrorPage.jsx'
import Flota from './pages/Flota/Flota.jsx'
import FlotaGps from './pages/FlotaGps/FlotaGps.jsx'
import Historial from './pages/Historial/Historial.jsx'
import Login from './pages/Login/Login.jsx'
import NotFound from './pages/NotFound/NotFound.jsx'
import { importarConRecarga } from './services/importarConRecarga.js'

export const router = createBrowserRouter([
  // Fuera de MainLayout: el login no muestra la navegación
  { path: '/login', element: <Login />, errorElement: <ErrorPage /> },
  // Página pública de descarga de la app móvil: sin sesión, para los teléfonos de terreno. Carga diferida: el generador
  // de QR solo se descarga al abrirla
  {
    path: '/app-movil',
    errorElement: <ErrorPage />,
    lazy: () => importarConRecarga(() => import('./pages/AppMovil/AppMovil.jsx')).then((m) => ({ Component: m.default })),
  },
  {
    // Todo el panel requiere sesión
    element: <RequireAuth />,
    // Último recurso: errores del propio MainLayout o de RequireAuth, a pantalla completa
    errorElement: <ErrorPage />,
    children: [
      {
        path: '/',
        element: <MainLayout />,
        children: [
          {
            // Errores de las páginas: se muestran dentro del layout, con el menú visible
            errorElement: <ErrorPage />,
            children: [
              { index: true, element: <Navigate to="/mapa" replace /> },
              {
                path: 'mapa',
                // Carga diferida: MapLibre pesa ~1 MB y no debe sumarse al login
                lazy: () =>
                  importarConRecarga(() => import('./pages/Mapa/Mapa.jsx')).then((m) => ({ Component: m.default })),
                hydrateFallbackElement: <SkeletonMapa />,
              },
              {
                // Gestión de la flota y sus GPS, historial y alertas: jefes de turno y administradores
                element: <RequireAuth roles={['JEFE_TURNO', 'ADMIN']} />,
                children: [
                  { path: 'flota', element: <Flota /> },
                  { path: 'flota/gps', element: <FlotaGps /> },
                  { path: 'historial', element: <Historial /> },
                  { path: 'alertas', element: <Alertas /> },
                ],
              },
              {
                // Dashboards (el estado de pago trae montos sensibles del contratista) y administración: solo ADMIN
                element: <RequireAuth roles={['ADMIN']} />,
                children: [
                  { path: 'dashboards', element: <Dashboards /> },
                  { path: 'admin', element: <Admin /> },
                  { path: 'admin/app-movil', element: <AdminVersionesApp /> },
                  { path: 'admin/gps', element: <AdminComandosGps /> },
                ],
              },
              { path: '*', element: <NotFound /> },
            ],
          },
        ],
      },
    ],
  },
])
