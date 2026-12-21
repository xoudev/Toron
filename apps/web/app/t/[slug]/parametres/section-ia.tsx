'use client';

import type { AiConfigRow, AiProviderKind } from '@toron/db';
import { useState, useTransition } from 'react';

import { PageGuide } from '@/components/page-guide';
import { ToriMascot } from '@/components/tori-mascot';

import { saveAiConfigAction, testAiConnectionAction } from './ai-actions';
import type { Viewer } from './parametres-client';

const RECOMMENDED_MODELS = ['qwen2.5:3b', 'qwen2.5:7b', 'mistral:7b', 'qwen2.5:1.5b'];

export function SectionIa({
  slug,
  viewer,
  aiConfig,
}: {
  slug: string;
  viewer: Viewer;
  aiConfig: AiConfigRow;
}) {
  const [enabled, setEnabled] = useState(aiConfig.enabled);
  const [provider, setProvider] = useState<AiProviderKind>(aiConfig.provider);
  const [endpointUrl, setEndpointUrl] = useState(aiConfig.endpointUrl);
  const [model, setModel] = useState(aiConfig.model);
  const [temperature, setTemperature] = useState(aiConfig.temperature);
  const [maxContextChunks, setMaxContextChunks] = useState(aiConfig.maxContextChunks);
  const [systemInstructions, setSystemInstructions] = useState(aiConfig.systemInstructions);

  const [detectedModels, setDetectedModels] = useState<string[]>([]);
  const [probeState, setProbeState] = useState<'idle' | 'ok' | 'fail'>(
    aiConfig.lastTestOk === true ? 'ok' : aiConfig.lastTestOk === false ? 'fail' : 'idle',
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [testing, startTestTransition] = useTransition();

  const isExtractive = provider === 'extractive';

  function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const res = await saveAiConfigAction(slug, fd);
      if (res.ok) setFeedback(res.message);
      else setError(res.message);
    });
  }

  function handleProbe() {
    setError(null);
    setFeedback(null);
    startTestTransition(async () => {
      const res = await testAiConnectionAction(slug, endpointUrl);
      if (res.ok) {
        setProbeState('ok');
        setDetectedModels(res.models);
        setFeedback(res.message);
      } else {
        setProbeState('fail');
        setDetectedModels([]);
        setError(res.message);
      }
    });
  }

  const statusPill = !enabled
    ? { cls: 'pill--muted', text: 'Désactivé' }
    : isExtractive
      ? { cls: 'pill--info', text: 'RAG Souverain local' }
      : probeState === 'ok'
        ? { cls: 'pill--ok', text: `${provider === 'ollama' ? 'Ollama' : 'OpenAI local'} · ${model}` }
        : probeState === 'fail'
          ? { cls: 'pill--warn', text: 'Repli RAG local' }
          : { cls: 'pill--ok', text: `${provider === 'ollama' ? 'Ollama' : 'OpenAI local'} · ${model}` };

  return (
    <>
      {error ? (
        <div className="mut-band ent-alert--danger" role="alert">
          <p>{error}</p>
        </div>
      ) : null}
      {feedback ? (
        <div className="mut-band ent-alert--ok" role="status">
          <p>{feedback}</p>
        </div>
      ) : null}

      <article className="card settings-card">
        <div className="settings-card-head">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                background: 'color-mix(in srgb, var(--accent) 10%, var(--surface-2))',
                border: '1px solid color-mix(in srgb, var(--accent) 26%, var(--border))',
                display: 'grid',
                placeItems: 'center',
                flex: 'none',
              }}
            >
              <ToriMascot size={36} mood={testing ? 'thinking' : probeState === 'ok' ? 'happy' : 'idle'} />
            </div>
            <div>
              <h2>Assistant IA local Tori & moteur RAG souverain</h2>
              <p className="hint">
                Connectez votre instance <b>Ollama</b> (ou serveur OpenAI-compatible local) pour interroger vos
                documents autorisés, vos risques, vos actions et la documentation Toron sans envoyer une seule donnée
                vers un cloud externe.
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <PageGuide
              id="tori-local-ai"
              label="Guide Ollama & Docker"
              title="Déployer Ollama en local pour Tori"
              summary="Activez le profil Docker IA souverain et téléchargez un modèle léger local en 3 commandes."
              steps={[
                {
                  title: '1. Démarrer le conteneur Ollama via Docker Compose',
                  body: 'Le profil ai démarre Ollama en boucle locale (port 11434) avec persistance des modèles sur volume Docker, sans exposition publique.',
                  snippet: 'docker compose --profile ai up -d',
                },
                {
                  title: '2. Télécharger le modèle local recommandé (qwen2.5:3b)',
                  body: 'qwen2.5:3b offre une excellente compréhension du français métier et un suivi rigoureux des faits même sur CPU (environ 2 Go RAM). Sur serveur doté d’un GPU ou de plus de RAM, qwen2.5:7b ou mistral:7b sont également d’excellents choix.',
                  snippet: 'docker exec -it toron-ollama ollama pull qwen2.5:3b',
                },
                {
                  title: '3. Vérifier la connexion dans Toron',
                  body: 'Cliquez sur « Tester Ollama » ci-dessous : Toron sonde /api/tags, liste automatiquement vos modèles installés et bascule en RAG extractif local si Ollama est éteint.',
                  snippet: 'curl http://127.0.0.1:11434/api/tags',
                },
              ]}
            />
            <span className={`pill ${statusPill.cls}`}>{statusPill.text}</span>
          </div>
        </div>

        <form onSubmit={handleSave} style={{ display: 'grid', gap: 16 }}>
          {isExtractive ? (
            <>
              <input type="hidden" name="endpointUrl" value={endpointUrl} />
              <input type="hidden" name="model" value={model} />
              <input type="hidden" name="temperature" value={String(temperature)} />
            </>
          ) : null}
          <label className="ent-inline-check" style={{ minHeight: 32 }}>
            <input
              type="checkbox"
              name="enabled"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={!viewer.canConfigure}
            />
            <span>Activer le copilote Tori (bouton flottant et raccourci Alt+I) pour les membres de l’organisation</span>
          </label>

          <div className="settings-grid">
            <label className="field">
              Moteur d’inférence local
              <select
                name="provider"
                value={provider}
                onChange={(e) => setProvider(e.target.value as AiProviderKind)}
                disabled={!viewer.canConfigure}
              >
                <option value="ollama">Ollama local (recommandé, /api/chat)</option>
                <option value="openai_compat">Serveur OpenAI-compatible local (/v1/chat/completions)</option>
                <option value="extractive">RAG extractif souverain uniquement (sans LLM ni GPU)</option>
              </select>
            </label>

            <label className="field">
              URL du serveur IA local
              <input
                name="endpointUrl"
                type="url"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                disabled={!viewer.canConfigure || isExtractive}
                required={!isExtractive}
                placeholder="http://127.0.0.1:11434"
              />
            </label>

            <label className="field">
              Modèle local actif
              <input
                name="model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                disabled={!viewer.canConfigure || isExtractive}
                required={!isExtractive}
                placeholder="qwen2.5:3b"
              />
            </label>

            <div className="field" style={{ display: 'grid', gap: 6 }}>
              <span>Sélection rapide des modèles</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', minHeight: 36 }}>
                {(detectedModels.length > 0 ? detectedModels : RECOMMENDED_MODELS).map((m) => {
                  const selected = model === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-ghost'}`}
                      style={{ minHeight: 28, padding: '3px 9px', fontSize: 11.5 }}
                      disabled={!viewer.canConfigure || isExtractive}
                      onClick={() => setModel(m)}
                    >
                      <code className="ds-mono" style={{ color: 'inherit' }}>{m}</code>
                    </button>
                  );
                })}
              </div>
              <span className="ds-muted" style={{ fontSize: 11 }}>
                {detectedModels.length > 0
                  ? `${detectedModels.length} modèle${detectedModels.length > 1 ? 's' : ''} détecté${detectedModels.length > 1 ? 's' : ''} sur votre serveur local.`
                  : 'Cliquez sur « Tester Ollama » pour découvrir automatiquement les modèles déjà téléchargés.'}
              </span>
            </div>

            <label className="field">
              Température de génération ({temperature.toFixed(2)})
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="range"
                  name="temperature"
                  min={0}
                  max={1}
                  step={0.05}
                  value={temperature}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                  disabled={!viewer.canConfigure || isExtractive}
                  style={{ flex: 1 }}
                />
                <code className="ds-mono" style={{ minWidth: 38, textAlign: 'right', fontSize: 12 }}>
                  {temperature.toFixed(2)}
                </code>
              </div>
              <span className="ds-muted" style={{ fontSize: 11 }}>
                0.15 à 0.25 recommandé pour des réponses factuelles et précises en audit.
              </span>
            </label>

            <label className="field">
              Extraits RAG injectés par question ({maxContextChunks})
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="range"
                  name="maxContextChunks"
                  min={2}
                  max={12}
                  step={1}
                  value={maxContextChunks}
                  onChange={(e) => setMaxContextChunks(Number(e.target.value))}
                  disabled={!viewer.canConfigure}
                  style={{ flex: 1 }}
                />
                <code className="ds-mono" style={{ minWidth: 38, textAlign: 'right', fontSize: 12 }}>
                  {maxContextChunks}
                </code>
              </div>
              <span className="ds-muted" style={{ fontSize: 11 }}>
                6 extraits offre le meilleur équilibre entre précision et vitesse sur CPU.
              </span>
            </label>

            <label className="field field--full">
              Consignes métier personnalisées (facultatif)
              <textarea
                name="systemInstructions"
                rows={3}
                maxLength={2000}
                value={systemInstructions}
                onChange={(e) => setSystemInstructions(e.target.value)}
                disabled={!viewer.canConfigure}
                placeholder="Ex. Répondre en priorité selon nos exigences ISO 27001 et NIS 2, mentionner le comité RSSI pour toute dérogation."
              />
            </label>
          </div>

          {aiConfig.lastTestedAt ? (
            <p className="ds-muted" style={{ margin: 0, fontSize: 12 }}>
              Dernier test de connexion locale :{' '}
              <b>{aiConfig.lastTestOk ? 'Réussi' : 'Échec'}</b> (
              {new Date(aiConfig.lastTestedAt).toLocaleString('fr-FR')}).
            </p>
          ) : null}

          {viewer.canConfigure ? (
            <div className="settings-actions" style={{ justifyContent: 'flex-start', gap: 10 }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pending || testing}>
                {pending ? 'Enregistrement...' : 'Enregistrer la configuration IA'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={pending || testing || isExtractive}
                onClick={handleProbe}
              >
                {testing ? 'Test en cours...' : 'Tester Ollama'}
              </button>
            </div>
          ) : null}
        </form>
      </article>

      <div className="infra-grid">
        <article className="card infra-card">
          <div className="infra-card-head">
            <strong>Cloisonnement RBAC & RLS strict</strong>
            <span className="pill pill--ok">Actif</span>
          </div>
          <p className="hint" style={{ margin: 0 }}>
            Avant toute indexation RAG, chaque document est filtré selon la classification réelle (Public, Interne,
            Confidentiel, Restreint) et l’identité de l’utilisateur connecté. Aucune donnée d’un autre tenant n’est
            accessible grâce aux politiques PostgreSQL RLS.
          </p>
        </article>

        <article className="card infra-card">
          <div className="infra-card-head">
            <strong>Zéro fuite cloud & repli garanti</strong>
            <span className="pill pill--info">Souverain</span>
          </div>
          <p className="hint" style={{ margin: 0 }}>
            Les requêtes restent sur votre hôte ou réseau privé (protection anti-SSRF contre les métadonnées cloud). Le
            journal d’audit enregistre uniquement les métadonnées techniques (moteur, nombre de citations, latence),
            jamais le texte brut de vos questions.
          </p>
        </article>
      </div>
    </>
  );
}
