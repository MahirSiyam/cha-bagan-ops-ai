import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { DashboardLayout } from '../layouts/DashboardLayout.js';
import { OverviewPage } from '../features/overview/OverviewPage.js';
import { MonitoringPage } from '../features/monitoring/MonitoringPage.js';
import { MeshPage } from '../features/mesh/MeshPage.js';
import { SloPage } from '../features/slo/SloPage.js';
import { IncidentsPage } from '../features/incidents/IncidentsPage.js';
import { IncidentDetailPage } from '../features/incidents/IncidentDetailPage.js';
import { EvidencePage } from '../features/evidence/EvidencePage.js';
import { RemediationPage } from '../features/remediation/RemediationPage.js';
import { ReviewPage } from '../features/review/ReviewPage.js';
import { VerificationPage } from '../features/verification/VerificationPage.js';
import { AuditPage } from '../features/audit/AuditPage.js';
import { SimulationPage } from '../features/simulation/SimulationPage.js';
import { SettingsPage } from '../features/settings/SettingsPage.js';
import { HealthPage } from '../features/health/HealthPage.js';
import { TelemetryHealthPage } from '../features/telemetry/TelemetryHealthPage.js';
import { LoginPage } from '../features/auth/LoginPage.js';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<DashboardLayout />}>
            <Route index element={<OverviewPage />} />
            <Route path="monitoring" element={<MonitoringPage />} />
            <Route path="mesh" element={<MeshPage />} />
            <Route path="slo" element={<SloPage />} />
            <Route path="incidents" element={<IncidentsPage />} />
            <Route path="incidents/:incidentId" element={<IncidentDetailPage />} />
            <Route path="evidence" element={<EvidencePage />} />
            <Route path="remediation" element={<RemediationPage />} />
            <Route path="review" element={<ReviewPage />} />
            <Route path="verification" element={<VerificationPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="simulation" element={<SimulationPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="telemetry-health" element={<TelemetryHealthPage />} />
            <Route path="health" element={<HealthPage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="directory" element={<Navigate to="/settings" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
