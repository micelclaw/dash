/**
 * Copyright (c) 2026 Micelclaw (Víctor García Valdunciel)
 * All rights reserved.
 *
 * This file is part of Micelclaw OS and is proprietary software.
 * Unauthorized copying, modification, distribution, or use of this
 * file, via any medium, is strictly prohibited.
 *
 * See LICENSE in the root of this repository for full terms.
 * https://micelclaw.com
 */

import { useEffect } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useNavigate, useParams } from 'react-router';
import { Compass } from 'lucide-react';
import { Toaster } from 'sonner';
import { useAuthStore } from '@/stores/auth.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useIsPhone } from '@/hooks/use-media-query';
import { LoginPage } from '@/pages/LoginPage';
import { RouteErrorBoundary } from '@/components/RouteErrorBoundary';
import { EmptyState } from '@/components/shared/EmptyState';
import { useDocumentLocale, useI18n } from '@/i18n';

import { initialDestination } from '@/components/onboarding/progress';
function InitialHome() {
 const user=useAuthStore(s=>s.user);
 return <Navigate to={initialDestination(user)==='/onboarding'?'/onboarding':'/chat'} replace/>;
}

function AuthGate() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const userId = useAuthStore((s) => s.user?.id ?? '');
  const generation = useAuthStore((s) => s.sessionGeneration);
  const owner = `${userId}:${generation}`;
  const settingsOwner = useSettingsStore((s) => s.ownerSession);
  const settings = useSettingsStore((s) => s.settings);
  const loading = useSettingsStore((s) => s.loading);
  const fetchSettings = useSettingsStore((s) => s.fetchSettings);
  const { t } = useI18n();

  useEffect(() => {
    if (isAuthenticated && (settingsOwner !== owner || (!settings && !loading))) void fetchSettings();
  }, [isAuthenticated, owner, settingsOwner, settings, loading, fetchSettings]);

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (settingsOwner !== owner || !settings) return <p role="status">{t('common.loading')}</p>;

  return <Outlet />;
}

// Lazy-loaded shell — loaded once authenticated
const ShellModule = () => import('@/components/shell/Shell').then((m) => ({ Component: m.Shell }));

/** Redirect con param: rutas legacy de whiteboard → /sketches/whiteboard/:fileId. */
function WhiteboardRedirect() {
  const { fileId } = useParams();
  return <Navigate to={`/sketches/whiteboard/${fileId}`} replace />;
}

/** Redirect con param: /diagrams/:fileId (legacy) → /sketches/:fileId. */
function DiagramsRedirect() {
  const { fileId } = useParams();
  return <Navigate to={`/sketches/${fileId}`} replace />;
}

/**
 * Catch-all para URLs que no matchean ninguna ruta (enlaces obsoletos, typos).
 * Antes caían en la pantalla por defecto de React Router ("Unexpected Application
 * Error… Hey developer, provide your own ErrorBoundary"). Ahora un 404 amigable
 * DENTRO del shell (queda cubierto por RouteErrorBoundary).
 */
function NotFound() {
  const navigate = useNavigate();
  const { t } = useI18n();
  return (
    <EmptyState
      icon={Compass}
      title={t('notFound.title')}
      description={t('notFound.description')}
      actions={[{ label: t('notFound.home'), onClick: () => navigate('/chat'), variant: 'primary' }]}
    />
  );
}

const router = createBrowserRouter([
  {
    element: <AuthGate />,
    children: [
      {path: '/onboarding', lazy: () => import('@/components/onboarding/InitialSetupPage')},
      {
        lazy: ShellModule,
        errorElement: <RouteErrorBoundary />,
        children: [
          { path: '/', element: <InitialHome /> },
          { path: '/chat', lazy: () => import('@/modules/chat/openclaw/chat-page-dash') },
          { path: '/search', lazy: () => import('@/modules/search/SearchPage') },
          { path: '/notes', lazy: () => import('@/modules/notes/NotesPage') },
          { path: '/calendar', lazy: () => import('@/modules/calendar/CalendarPage') },
          { path: '/mail', lazy: () => import('@/modules/mail/MailPage') },
          { path: '/contacts', lazy: () => import('@/modules/contacts/ContactsPage') },
          { path: '/diary', lazy: () => import('@/modules/diary/DiaryPage') },
          { path: '/bookmarks', lazy: () => import('@/modules/bookmarks/BookmarksPage') },
          { path: '/tools', lazy: () => import('@/modules/tools/ToolsPage') },
          // Módulo Sketches: sub-secciones Diagrams (editor propio) y
          // Whiteboards (Excalidraw). Las rutas estáticas van ANTES de
          // /sketches/:fileId para que no las capture como fileId.
          { path: '/sketches', lazy: () => import('@/modules/sketches/SketchesPage') },
          { path: '/sketches/whiteboard', lazy: () => import('@/modules/sketches/whiteboard/WhiteboardPage') },
          { path: '/sketches/whiteboard/:fileId', lazy: () => import('@/modules/sketches/whiteboard/WhiteboardPage') },
          { path: '/sketches/:fileId', lazy: () => import('@/modules/sketches/DiagramEditor') },
          // Redirects legacy (bookmarks + deep-links de skills de agentes):
          // el módulo se llamaba Diagrams y vivía en /diagrams.
          { path: '/diagrams', element: <Navigate to="/sketches" replace /> },
          { path: '/diagrams/whiteboard', element: <Navigate to="/sketches/whiteboard" replace /> },
          { path: '/diagrams/whiteboard/:fileId', element: <WhiteboardRedirect /> },
          { path: '/diagrams/:fileId', element: <DiagramsRedirect /> },
          { path: '/inventory', lazy: () => import('@/modules/inventory/InventoryPage') },
          { path: '/projects', lazy: () => import('@/modules/projects/ProjectsPage') },
          { path: '/projects/:boardId', lazy: () => import('@/modules/projects/BoardView') },
          // Redirects de bookmarks viejos: el whiteboard vivió en Tools.
          { path: '/tools/whiteboard', element: <Navigate to="/sketches/whiteboard" replace /> },
          { path: '/tools/whiteboard/:fileId', element: <WhiteboardRedirect /> },
          { path: '/office', lazy: () => import('@/modules/office/OfficeLauncher') },
          // Atajos docs/sheets/presentations.<dom> → crea un blanco y abre el editor.
          { path: '/office/new', lazy: () => import('@/modules/office/NewDocumentHandler') },
          { path: '/office/edit/:fileId', lazy: () => import('@/modules/office/OnlyOfficeEditor') },
          { path: '/office/pdf/:fileId', lazy: () => import('@/modules/office/PdfViewer') },
          { path: '/office/pdf/tools', lazy: () => import('@/modules/office/PdfToolsFrame') },
          { path: '/office/databases', lazy: () => import('@/modules/office/DatabasesFrame') },
          { path: '/finance', lazy: () => import('@/modules/finance/FinanceLauncher') },
          { path: '/finance/firefly/*', element: <Navigate to="/finance?tab=personal" replace /> },
          { path: '/finance/solidinvoice/*', element: <Navigate to="/finance?tab=facturacion" replace /> },
          { path: '/video', lazy: () => import('@/modules/video/VideoPage') },
          { path: '/music', lazy: () => import('@/modules/music/MusicPage') },
          { path: '/books', lazy: () => import('@/modules/books/BooksPage') },
          { path: '/multimedia', lazy: () => import('@/modules/multimedia/MultimediaPage') },
          { path: '/multimedia/jellyfin', lazy: () => import('@/modules/multimedia/JellyfinPage') },
          { path: '/multimedia/qbittorrent', lazy: () => import('@/modules/multimedia/QbittorrentPage') },
          { path: '/multimedia/radarr', lazy: () => import('@/modules/multimedia/RadarrPage') },
          { path: '/multimedia/sonarr', lazy: () => import('@/modules/multimedia/SonarrPage') },
          { path: '/multimedia/lidarr', lazy: () => import('@/modules/multimedia/LidarrPage') },
          { path: '/multimedia/readarr', lazy: () => import('@/modules/multimedia/ReadarrPage') },
          { path: '/multimedia/jackett', lazy: () => import('@/modules/multimedia/JackettPage') },
          { path: '/multimedia/jellyseerr', lazy: () => import('@/modules/multimedia/JellyseerrPage') },
          { path: '/multimedia/navidrome', lazy: () => import('@/modules/multimedia/NavidromePage') },
          { path: '/multimedia/calibreweb', lazy: () => import('@/modules/multimedia/CalibreWebPage') },
          { path: '/multimedia/audiobookshelf', lazy: () => import('@/modules/multimedia/AudiobookshelfPage') },
          { path: '/crypto', lazy: () => import('@/modules/crypto/CryptoPage') },
          { path: '/crypto/btcpay', lazy: () => import('@/modules/crypto/btcpay/BtcPayEmbed') },
          { path: '/crypto/lightning', lazy: () => import('@/modules/crypto/lightning/LightningViewport') },
          { path: '/crypto/monero/wallet', lazy: () => import('@/modules/crypto/monero/viewport/MoneroWalletViewport') },
          { path: '/crypto/rotki', lazy: () => import('@/modules/crypto/rotki/RotkiEmbed') },
          { path: '/messages', lazy: () => import('@/modules/messages/MessagesPage') },
          { path: '/feeds', lazy: () => import('@/modules/feeds/FeedsPage') },
          { path: '/feeds/:feedId', lazy: () => import('@/modules/feeds/FeedsPage') },
          { path: '/drive', lazy: () => import('@/modules/drive/DrivePage') },
          { path: '/photos', lazy: () => import('@/modules/photos/PhotosPage') },
          { path: '/agents', lazy: () => import('@/modules/agents/AgentsPage') },
          { path: '/explorer', lazy: () => import('@/modules/explorer/ExplorerPage') },
          { path: '/storage', lazy: () => import('@/modules/storage/StoragePage') },
          { path: '/processes', lazy: () => import('@/modules/processes/ProcessesPage') },
          { path: '/vpn', lazy: () => import('@/modules/vpn/VpnPage') },
          { path: '/proxy', lazy: () => import('@/modules/proxy/ProxyPage') },
          { path: '/dns', lazy: () => import('@/modules/dns/DnsModule') },
          { path: '/portainer', lazy: () => import('@/modules/portainer/PortainerPage') },
          { path: '/mail-server/*', lazy: () => import('@/modules/mail-server/MailServerModule') },
          { path: '/terminal', lazy: () => import('@/modules/terminal/TerminalPage') },
          { path: '/approvals', lazy: () => import('@/modules/approvals/ApprovalsPage') },
          { path: '/digest/history', lazy: () => import('@/modules/digest/DigestHistoryPage') },
          { path: '/settings', lazy: () => import('@/modules/settings/SettingsPage') },
          // Ola 7 (oc7-7): Raw JSON editor — admin-only, registered BEFORE
          // /settings/:section so the literal "raw" wins over the param.
          { path: '/settings/raw', lazy: () => import('@/modules/settings/RawConfigPage').then((m) => ({ Component: m.default })) },
          { path: '/settings/devices', element: <Navigate to="/gateway?tab=devices" replace /> },
          { path: '/settings/:section', lazy: () => import('@/modules/settings/SettingsPage') },
          { path: '/micelhub', lazy: () => import('@/modules/micelhub/MicelHubPage') },
          { path: '/gateway', lazy: () => import('@/modules/gateway/GatewayPage') },
          // MicelFlow retirado (2026-06-30): rutas /flows eliminadas; la automatización es n8n.
          // Ruta genérica de módulos dinámicos (apps L3 servidas por Core como
          // iframe): el AppModuleHost resuelve :appName contra el ui-modules store.
          { path: '/app/:appName', lazy: () => import('@/modules/app-host/AppModuleHost') },
          { path: '/activity', lazy: () => import('@/modules/activity/ActivityModule') },
          { path: '/studio', lazy: () => import('@/modules/studio/StudioPage') },
          { path: '/studio/:projectId', lazy: () => import('@/modules/studio/ProjectDetailPage') },
          // Dev-only routes
          ...(import.meta.env.DEV
            ? [{ path: '/dev/components', lazy: () => import('@/modules/dev/ComponentsDemo') }]
            : []),
          // Catch-all: cualquier URL sin match → 404 amigable (dentro del shell).
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
  { path: '/login', element: <LoginPage /> },
  { path: '/oauth/callback', lazy: () => import('@/modules/oauth/OAuthCallbackPage') },
  // Landing PÚBLICA de share links (sin login) — los datos vienen de los
  // endpoints públicos /api/v1/share/:token/* de Core.
  { path: '/share/:token', lazy: () => import('@/modules/share/PublicSharePage') },
  // Página "wake": Caddy redirige aquí (302) al ir a un `.claw` de un servicio
  // del sistema DETENIDO. Renderiza branded siempre; el botón Activar usa la
  // sesión (si no hay, enlaza a login).
  { path: '/wake', lazy: () => import('@/modules/service-wake/ServiceWakePage') },
  // Fallback del PWA share target cuando el Service Worker no está activo
  // (dev sin SW): el SW normalmente intercepta POST /share-target, cachea los
  // blobs y redirige aquí; este GET solo rebota a Photos (el body se pierde sin
  // SW, comportamiento aceptable). AuthGate de /photos pedirá login si hace falta.
  { path: '/share-target', element: <Navigate to="/photos?shared=1" replace /> },
]);

export function App() {
  useDocumentLocale();
  const notifSettings = useSettingsStore(s => s.settings?.notifications);
  const isPhone = useIsPhone();
  // En móvil el borde inferior lo tapa la MobileBottomNav + el FAB "+", así que
  // los toasts abajo casi no se ven → forzamos top-center en teléfono. En
  // escritorio respetamos la preferencia del usuario (bottom-right por defecto).
  const toastPosition = isPhone ? 'top-center' : (notifSettings?.toast_position ?? 'bottom-right');
  const toastDuration = notifSettings?.toast_duration_ms ?? 5000;

  return (
    <>
      <RouterProvider router={router} />
      <Toaster
        position={toastPosition}
        duration={toastDuration}
        toastOptions={{
          style: {
            background: 'var(--card)',
            color: 'var(--text)',
            border: '1px solid var(--border)',
            fontFamily: 'var(--font-sans)',
          },
        }}
      />
    </>
  );
}
