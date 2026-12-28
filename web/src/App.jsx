import { useEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { EINRICHTUNG_GATE_QUERY_KEY } from '@/lib/einrichtung-gate';
import { istSchlankeHilfe } from '@/lib/docs';
import { useAuth } from '@/hooks/useAuth';
import { AppShell } from '@/components/layout/AppShell';
import StepUpDialog from '@/components/StepUpDialog';
import IosApp from '@/components/IosApp';
import { Button } from '@/components/ui/button';
import { istIosApp } from '@/lib/ios-app';
import { loginAdresse, zielNachLogin } from '@/lib/login-rueckweg';
import { merkeSeite } from '@/lib/hilfe-zurueck';
import { Spinner } from '@/components/ui/spinner';
import { Logo } from '@/components/ui/Logo';
import LoginPage from '@/pages/LoginPage';
import DashboardPage from '@/pages/DashboardPage';
import PostbuchListPage from '@/pages/PostbuchListPage';
import DocumentDetailPage from '@/pages/DocumentDetailPage';
import AktenPage from '@/pages/AktenPage';
import AblageSprungPage from '@/pages/AblageSprungPage';
import AktenListPage from '@/pages/AktenListPage';
import AkteDetailPage from '@/pages/AkteDetailPage';
import OriginaleListPage from '@/pages/OriginaleListPage';
import SearchPage from '@/pages/SearchPage';
import UnbezahltPage from '@/pages/UnbezahltPage';
import KuerzungenPage from '@/pages/KuerzungenPage';
import PeriodenPage from '@/pages/PeriodenPage';
import HandwerkerPage from '@/pages/HandwerkerPage';
import GesundheitskostenPage from '@/pages/GesundheitskostenPage';
import LogsPage from '@/pages/LogsPage';
import FotoImportPage from '@/pages/FotoImportPage';
import SaldenPage from '@/pages/SaldenPage';
import SaldoDetailPage from '@/pages/SaldoDetailPage';
import WiedervorlagenPage from '@/pages/WiedervorlagenPage';
import SettingsPage from '@/pages/SettingsPage';
import ImportPage from '@/pages/ImportPage';
import EingangDetailPage from '@/pages/EingangDetailPage';
import DuplikatVergleichPage from '@/pages/DuplikatVergleichPage';
import ImportwegePage from '@/pages/ImportwegePage';
import AssistantPage from '@/pages/AssistantPage';
import EinrichtungPage from '@/pages/EinrichtungPage';
import AblageUmzugPage from '@/pages/AblageUmzugPage';
import HilfePage from '@/pages/HilfePage';
import ScannerKalibrierungPage from '@/pages/ScannerKalibrierungPage';

// Hilfe ohne App-Navigation: bei offener Einrichtung (übrige Seiten gesperrt)
// und für Tabs, die ein Assistent über schlankeHilfeUrl() geöffnet hat.
// Merkt die letzte Seite außerhalb der Hilfe für den Rücksprung aus der Hilfe.
function SeitenMerker() {
  const { pathname, search } = useLocation();
  useEffect(() => { merkeSeite({ pathname, search }); }, [pathname, search]);
  return null;
}

function SchlankeHilfe({ einrichtungOffen }) {
  return (
    <div className="flex h-screen flex-col bg-background seiten-safe">
      <header className="kopf-safe border-b">
        <div className="flex items-center gap-3 px-4 py-2.5">
          <Logo size={30} />
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight">Hilfe</p>
            <p className="text-[11px] text-muted-foreground leading-tight">
              {einrichtungOffen ? 'postbuch.net wird noch eingerichtet' : `postbuch.net · v${__APP_VERSION__}`}
            </p>
          </div>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto pb-safe">
        <Outlet />
      </main>
    </div>
  );
}

function EinrichtungsGate({ children }) {
  const { authenticated, isAdmin } = useAuth();
  const location = useLocation();
  const hilfePfad = location.pathname === '/hilfe' || location.pathname.startsWith('/hilfe/');
  const { data, isLoading, isError } = useQuery({
    queryKey: EINRICHTUNG_GATE_QUERY_KEY,
    queryFn: () => api.settingsPublic.einrichtungGate(),
    enabled: authenticated === true && !location.pathname.startsWith('/einrichtung/'),
    retry: false,
    staleTime: 5_000,
  });
  // Nach einer Wiederherstellung, bei der etwas rot ist oder vom gesicherten
  // System abweicht, einmalig in den Assistenten führen. Das Backend merkt
  // sich die Einladung, danach bleibt nur die Karte auf dem Dashboard.
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const einladen = Boolean(isAdmin && data?.nachRestoreEinladen && !data?.blockiert);
  const eingeladen = useRef(false);
  useEffect(() => {
    if (!einladen || eingeladen.current) return;
    eingeladen.current = true;
    api.einrichtung.nachRestoreEingeladen()
      .catch(() => null)
      .finally(() => {
        queryClient.invalidateQueries({ queryKey: EINRICHTUNG_GATE_QUERY_KEY });
        queryClient.invalidateQueries({ queryKey: ['einrichtung'] });
        navigate('/einrichtung/willkommen', { replace: true, state: { from: location.pathname } });
      });
  }, [einladen, navigate, queryClient, location.pathname]);
  if (authenticated === true && isLoading) {
    return <div className="flex items-center justify-center h-screen"><Spinner className="h-8 w-8" /></div>;
  }
  if (authenticated === true && isError) {
    return (
      <div className="min-h-screen grid place-items-center bg-muted/30 p-6">
        <div className="max-w-md rounded-xl border bg-card p-6 text-center shadow-sm">
          <h1 className="text-lg font-semibold">Einrichtungsstatus nicht erreichbar</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Die Oberfläche bleibt geschlossen, bis postbuch.net den Einrichtungszustand sicher prüfen kann. Bitte lade die Seite erneut.
          </p>
          {/* Die installierte iPhone-App hat keinen Neuladen-Knopf. */}
          {istIosApp() && <Button className="mt-4" onClick={() => window.location.reload()}>Erneut laden</Button>}
        </div>
      </div>
    );
  }
  if (data?.blockiert) {
    // Die Hilfe bleibt auch bei offener Einrichtung erreichbar – der Assistent
    // verweist selbst auf ihre Kapitel.
    if (hilfePfad) return <SchlankeHilfe einrichtungOffen />;
    if (isAdmin) return <Navigate to="/einrichtung/willkommen" replace state={{ from: location.pathname }} />;
    return (
      <div className="min-h-screen grid place-items-center bg-muted/30 p-6">
        <div className="max-w-md rounded-xl border bg-card p-6 text-center shadow-sm">
          <h1 className="text-lg font-semibold">postbuch.net wird noch eingerichtet</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Eine administrierende Person muss die Ersteinrichtung abschließen. Danach ist die Oberfläche für dich verfügbar.
          </p>
        </div>
      </div>
    );
  }
  if (hilfePfad && istSchlankeHilfe(location.search)) return <SchlankeHilfe />;
  return children;
}

function ProtectedRoute({ children }) {
  const { authenticated, abgemeldet } = useAuth();
  const location = useLocation();
  if (authenticated === null) {
    return (
      <div className="flex items-center justify-center h-screen">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }
  if (!authenticated) return <Navigate to={abgemeldet ? '/login' : loginAdresse(location)} replace />;
  return children;
}

// Nur eigene Dokumente: Dokumentliste, Dokumentdetail, Suche, Hilfe und das
// eigene Konto. Alles andere leitet auf die Dokumentliste um; der Server
// sperrt diese Bereiche für das Konto ohnehin.
const EINGESCHRAENKT_PFADE = [/^\/postbuch(\/[^/]+)?\/?$/, /^\/search\/?$/, /^\/hilfe(\/.*)?$/, /^\/einstellungen\/?$/];

function LesebereichGate({ children }) {
  const { istEingeschraenkt } = useAuth();
  const location = useLocation();
  if (istEingeschraenkt && !EINGESCHRAENKT_PFADE.some((re) => re.test(location.pathname))) {
    return <Navigate to="/postbuch" replace />;
  }
  return children;
}

function AdminRoute({ children }) {
  const { authenticated, abgemeldet, isAdmin } = useAuth();
  const location = useLocation();
  if (authenticated === null) {
    return (
      <div className="flex items-center justify-center h-screen">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }
  if (!authenticated) return <Navigate to={abgemeldet ? '/login' : loginAdresse(location)} replace />;
  if (!isAdmin) return <Navigate to="/" replace />;
  return children;
}

// Anmeldeseite; angemeldet geht es sofort zur gewünschten Seite weiter.
function LoginRoute() {
  const { authenticated } = useAuth();
  const { search } = useLocation();
  return authenticated ? <Navigate to={zielNachLogin(search)} replace /> : <LoginPage />;
}

// Adresse aus Discord-Nachrichten; entschieden wird in der Vergleichsansicht.
function EntscheidungWeiterleitung() {
  const { jobId } = useParams();
  return <Navigate to={`/import/duplikat/${encodeURIComponent(jobId)}`} replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <StepUpDialog />
      <IosApp />
      <SeitenMerker />
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route path="/" element={
          <ProtectedRoute>
            <EinrichtungsGate><LesebereichGate><AppShell /></LesebereichGate></EinrichtungsGate>
          </ProtectedRoute>
        }>
          <Route index element={<DashboardPage />} />
          <Route path="import" element={<ImportPage />} />
          <Route path="import/eingang/:schluessel" element={<EingangDetailPage />} />
          <Route path="import/duplikat/:jobId" element={<DuplikatVergleichPage />} />
          <Route path="importwege" element={<ImportwegePage />} />
          <Route path="postbuch" element={<PostbuchListPage />} />
          <Route path="postbuch/:postid" element={<DocumentDetailPage />} />
          <Route path="akten" element={<AktenPage />}>
            <Route index element={<Navigate to="elektronisch" replace />} />
            <Route path="elektronisch" element={<AktenListPage />} />
            <Route path="originale" element={<OriginaleListPage />} />
          </Route>
          <Route path="akten/:akteid" element={<AkteDetailPage />} />
          <Route path="mappe/:ablageid" element={<AblageSprungPage />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="assistent" element={<AssistantPage />} />
          <Route path="analyse/unbezahlt" element={<UnbezahltPage />} />
          <Route path="analyse/kuerzungen" element={<KuerzungenPage />} />
          <Route path="analyse/perioden" element={<PeriodenPage />} />
          <Route path="analyse/handwerker" element={<HandwerkerPage />} />
          <Route path="analyse/gesundheitskosten" element={<GesundheitskostenPage />} />
          <Route path="analyse/salden" element={<SaldenPage />} />
          <Route path="analyse/salden/:id" element={<SaldoDetailPage />} />
          <Route path="analyse/wiedervorlagen" element={<WiedervorlagenPage />} />
          <Route path="logs" element={<LogsPage />} />
          <Route path="foto-import" element={<FotoImportPage />} />
          {/* Anwenderdokumentation aus docs/ – kommt aus der eigenen Instanz,
              braucht kein Internet. */}
          <Route path="hilfe" element={<HilfePage />} />
          <Route path="hilfe/:kapitel" element={<HilfePage />} />
          <Route path="nutzerverwaltung" element={<Navigate to="/einstellungen?tab=menschen" replace />} />
          <Route path="einstellungen" element={
            <ProtectedRoute>
              <SettingsPage />
            </ProtectedRoute>
          } />
          <Route path="backup" element={<Navigate to="/einstellungen?tab=backup" replace />} />
        </Route>
        <Route path="entscheidung/:jobId" element={<EntscheidungWeiterleitung />} />
        <Route path="einrichtung/:schritt" element={
          <AdminRoute><EinrichtungPage /></AdminRoute>
        } />
        <Route path="ablage-umzug/:schritt" element={
          <AdminRoute><AblageUmzugPage /></AdminRoute>
        } />
        <Route path="scanner-kalibrierung/:schritt" element={
          <AdminRoute><ScannerKalibrierungPage /></AdminRoute>
        } />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
