import { canEditModule } from '@toron/core';
import { listConnectors, listControls, withTenant } from '@toron/db';
import { ThemeToggle, Topbar } from '@toron/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { PageGuide } from '@/components/page-guide';
import { appDb } from '@/lib/db';
import { getTenantContext } from '@/lib/tenant-context-cache';

import { ConnectorsBoard } from './connectors-board';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Connecteurs continus · Toron' };

export default async function ConnectorsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  if (ctx.verdict !== 'autorise') redirect(`/t/${slug}`);

  const { connectors, controls } = await withTenant(appDb().db, ctx.tenantId, async (tx) => ({
    connectors: await listConnectors(tx),
    controls: await listControls(tx),
  }));

  return (
    <>
      <Topbar
        crumbRoot="Qualité & Système"
        crumbCurrent="Connecteurs continus"
        actions={
          <>
            <PageGuide
              id="connecteurs"
              title="Configurer un connecteur de conformité"
              summary="Collectez automatiquement des preuves techniques scellées SHA-256 sans quitter Toron."
              steps={[
                {
                  title: '1. Choisir une sonde adaptée',
                  body: 'Commencez sans aucun jeton avec HTTPS/TLS (URL publique de votre site ou appli) ou DNS Messagerie (votre nom de domaine pour SPF/DMARC).',
                  snippet: 'https://www.votre-domaine.fr',
                },
                {
                  title: '2. Connecter GitHub ou GitLab (facultatif)',
                  body: 'Créez un Personal Access Token en lecture seule (GitHub : repo read-only ; GitLab : read_api), puis saisissez proprietaire/depot ou l’URL projet.',
                },
                {
                  title: '3. Associer un contrôle interne',
                  body: 'Liez la sonde à un contrôle existant : un résultat conforme archive son rapport JSON scellé dans le Coffre de preuves et le rattache au contrôle, au plus une fois par semaine. Une dérive ou une erreur ne produit jamais de preuve.',
                },
                {
                  title: '4. Laisser tourner et suivre les dérives',
                  body: 'La sonde s’exécute seule chaque jour ou chaque semaine selon la fréquence choisie ; « Exécuter » la lance tout de suite. Les points en échec passent en statut Dérive détectée.',
                },
              ]}
            />
            <ThemeToggle />
          </>
        }
      />
      <main className="app-page">
        <div className="page-head">
          <div>
            <h1>Connecteurs continus</h1>
            <p className="sub">
              Toron interroge vos outils (sites web, messagerie, GitHub, GitLab, Entra ID, scanners) et peut
              archiver les résultats conformes parmi vos preuves.
            </p>
          </div>
        </div>
        <ConnectorsBoard
          slug={slug}
          canEdit={canEditModule(ctx.access, 'automatisations')}
          connectors={connectors}
          controls={controls.map((c) => ({ id: c.id, title: c.title }))}
        />
      </main>
    </>
  );
}
