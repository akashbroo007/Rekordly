import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { CircleStop, Info, MonitorPlay, Plus, Radio, Share2, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Dialog, DialogContent, EmptyState, Input, PageContainer, SectionHeader } from '@rekordly/ui';
import type { CaptureStatusDto, ConsentDecisionDto, SessionCaptureEventDto } from '@rekordly/shared/contracts';

/**
 * Session Capture — the DVR with a viewfinder.
 *
 * The acquisition ladder is automatic: the app probes R1 (public room feed),
 * R2 (free private preview) and R3 (group show) by intercepting the site's
 * own manifests on our partition, records the first surface that yields live
 * video with `-c copy`, and hops rungs mid-record when the surface churns.
 * The active rung is shown live; Start/Stop and the target list live here;
 * the same actions exist in the tray and on Ctrl+Alt+R.
 */

const RUNG_LABELS: Record<string, string> = {
  R1: 'R1 · Room feed',
  R2: 'R2 · Preview feed',
  R3: 'R3 · Group show',
  R4: 'R4 · Guest access',
  R5: 'R5 · Screen share',
  R6: 'R6 · View capture',
};

const STATE_VARIANTS: Record<string, 'success' | 'warning' | 'muted' | 'info'> = {
  public: 'success',
  private: 'warning',
  group: 'info',
  offline: 'muted',
  unknown: 'muted',
};

function fmtElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h > 0 ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function SessionCapturePage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const [newUrl, setNewUrl] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [status, setStatus] = useState<CaptureStatusDto | null>(null);
  const [lastEvent, setLastEvent] = useState<SessionCaptureEventDto | null>(null);

  const targetsQuery = useQuery({
    queryKey: ['session-capture-targets'],
    queryFn: () => window.desktop.sessionCapture.listTargets(),
  });
  const statusQuery = useQuery({
    queryKey: ['session-capture-status'],
    queryFn: () => window.desktop.sessionCapture.getStatus(),
    refetchInterval: 1000,
  });

  useEffect(() => {
    if (statusQuery.data !== undefined) setStatus(statusQuery.data);
  }, [statusQuery.data]);

  useEffect(() => {
    const unsubscribe = window.desktop.sessionCapture.onEvent((event) => {
      setLastEvent(event);
      void queryClient.invalidateQueries({ queryKey: ['session-capture-targets'] });
      if (event.type !== 'started') {
        void queryClient.invalidateQueries({ queryKey: ['session-capture-status'] });
      }
    });
    return unsubscribe;
  }, [queryClient]);

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['session-capture-targets'] });
    void queryClient.invalidateQueries({ queryKey: ['session-capture-status'] });
    void queryClient.invalidateQueries({ queryKey: ['recordings-list'] });
  };

  const addTarget = useMutation({
    mutationFn: (input: { url: string; displayName?: string }) => window.desktop.sessionCapture.addTarget(input),
    onSuccess: () => {
      setNewUrl('');
      setAddError(null);
      invalidate();
    },
    onError: (err) => setAddError(err instanceof Error ? err.message : String(err)),
  });
  const startCapture = useMutation({
    mutationFn: (targetId?: string) => window.desktop.sessionCapture.start(targetId),
    onSuccess: invalidate,
    onError: (err) => setAddError(err instanceof Error ? err.message : String(err)),
  });
  const stopCapture = useMutation({
    mutationFn: () => window.desktop.sessionCapture.stop(),
    onSuccess: invalidate,
  });
  const startShare = useMutation({
    mutationFn: () => window.desktop.sessionCapture.startShare(),
    onSuccess: invalidate,
    onError: (err) => setAddError(err instanceof Error ? err.message : String(err)),
  });
  const removeTarget = useMutation({
    mutationFn: (id: string) => window.desktop.sessionCapture.removeTarget(id),
    onSuccess: invalidate,
  });
  const toggleEnabled = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      window.desktop.sessionCapture.setTargetEnabled(id, enabled),
    onSuccess: invalidate,
  });
  const setConsent = useMutation({
    mutationFn: ({ targetId, decision }: { targetId: string; decision: ConsentDecisionDto }) =>
      window.desktop.sessionCapture.setConsent(targetId, decision),
    onSuccess: invalidate,
  });

  const targets = targetsQuery.data ?? [];
  const recording = (status?.recording ?? false) || startCapture.isPending;
  const pendingConsent = status?.pendingConsent ?? null;

  // R6 black-frames fallback setting (applies after restart).
  const gpuModeQuery = useQuery({
    queryKey: ['session-capture-gpu-mode'],
    queryFn: () => window.desktop.sessionCapture.getGpuMode(),
  });
  const setGpuMode = useMutation({
    mutationFn: (mode: 'default' | 'gpu-off') => window.desktop.sessionCapture.setGpuMode(mode),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['session-capture-gpu-mode'] }),
  });

  return (
    <PageContainer>
      <SectionHeader
        title="Session Capture"
        description="Add a performer, and the DVR finds a free surface by itself: room feed, preview feed, or group show — recorded as a perfect copy and filed into the Library."
        actions={
          <>
            <Button variant="secondary" onClick={() => startShare.mutate()}>
              <Share2 size={14} /> Record a shared screen
            </Button>
            {recording ? (
              <Button variant="danger" onClick={() => stopCapture.mutate()} loading={stopCapture.isPending}>
                <CircleStop size={14} /> Stop
              </Button>
            ) : (
              <Button onClick={() => startCapture.mutate(undefined)} loading={startCapture.isPending}>
                <Radio size={14} /> Start capture
              </Button>
            )}
          </>
        }
      />

      {/* Live status strip */}
      <Card className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-2">
          <span
            className={`inline-block h-2.5 w-2.5 rounded-full ${recording ? 'bg-error' : 'bg-border'}`}
            aria-hidden
          />
          <span className="text-sm font-medium text-foreground">
            {recording ? 'Recording' : 'Idle'}
          </span>
        </div>
        {recording && status?.rung != null && (
          <Badge variant="info">{RUNG_LABELS[status.rung]}</Badge>
        )}
        {recording && status?.displayName != null && (
          <span className="text-sm text-foreground-muted">{status.displayName}</span>
        )}
        {recording && <span className="font-mono text-sm tabular-nums text-foreground">{fmtElapsed(status?.elapsedSeconds ?? 0)}</span>}
        {recording && status?.viewerRole != null && (
          <span className="text-xs text-foreground-muted">role: {status.viewerRole}</span>
        )}
        {lastEvent?.message != null && (
          <span className="min-w-0 flex-1 truncate text-xs text-foreground-muted">{lastEvent.message}</span>
        )}
        <span className="ml-auto text-xs text-foreground-muted">Ctrl+Alt+R toggles capture from anywhere</span>
      </Card>

      {/* AUDIO: document the bundled loopback path instead of recording silently mute */}
      {status?.screenAudio === 'missing' && (
        <Card className="flex items-start gap-3 border-warning/30 bg-warning/5">
          <Info size={16} className="mt-0.5 shrink-0 text-warning" />
          <p className="text-xs leading-relaxed text-foreground-secondary">
            Screen-share and view captures (R5/R6) currently have no audio source. For one-line audio, install the free
            loopback driver and restart the app:{' '}
            <button
              type="button"
              className="underline underline-offset-2 text-info hover:text-info/80"
              onClick={() => void window.desktop.app.openUrl('https://sourceforge.net/projects/screen-capturer-recorder/')}
            >
              virtual-audio-capturer (Screen Capturer Recorder)
            </button>
            . Video-only recording stays available without it.
          </p>
        </Card>
      )}

      {/* BUG 2a: GPU fallback for black R6 output */}
      <Card className="flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground-secondary">
          <input
            type="checkbox"
            checked={gpuModeQuery.data === 'gpu-off'}
            onChange={(e) => setGpuMode.mutate(e.target.checked ? 'gpu-off' : 'default')}
          />
          Force GPU off (--disable-gpu)
        </label>
        <span className="text-xs text-foreground-muted">
          Fixes black view captures on some GPU setups — applies after restarting Rekordly.
        </span>
      </Card>

      {/* Consent prompt */}
      {pendingConsent !== null && (
        <ConsentDialog
          displayName={pendingConsent.displayName}
          script={pendingConsent.script}
          share={pendingConsent.share}
          onAnswer={(decision) => {
            setConsent.mutate({ targetId: pendingConsent.targetId, decision });
          }}
        />
      )}

      {/* Target list */}
      <Card>
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input
              label="Add a performer"
              placeholder="Room URL, e.g. https://site.com/performer"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              error={addError ?? undefined}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newUrl.trim() !== '') addTarget.mutate({ url: newUrl });
              }}
            />
          </div>
          <Button
            onClick={() => addTarget.mutate({ url: newUrl })}
            loading={addTarget.isPending}
            disabled={newUrl.trim() === ''}
          >
            <Plus size={14} /> Add
          </Button>
        </div>

        {targets.length === 0 ? (
          <EmptyState
            icon={MonitorPlay}
            title="No performers yet"
            description="Paste a performer's room URL above. When their room goes private, the watcher auto-arms and records whatever free surface the site serves."
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {targets.map((target) => (
              <li
                key={target.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-panel px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{target.displayName}</span>
                    <Badge variant={STATE_VARIANTS[target.roomState] ?? 'muted'}>{target.roomState}</Badge>
                    {target.recording && status?.rung != null && (
                      <Badge variant="info">{RUNG_LABELS[status.rung]}</Badge>
                    )}
                  </div>
                  <div className="truncate text-xs text-foreground-muted">{target.siteHost}</div>
                </div>
                <Badge variant={target.consent === 'yes' ? 'success' : target.consent === 'no' ? 'error' : 'muted'}>
                  consent: {target.consent}
                </Badge>
                {target.consent !== 'yes' && target.consent !== 'no' && (
                  <Button variant="ghost" size="sm" onClick={() => setConsent.mutate({ targetId: target.id, decision: 'yes' })}>
                    Grant
                  </Button>
                )}
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-foreground-secondary">
                  <input
                    type="checkbox"
                    checked={target.enabled}
                    onChange={(e) => toggleEnabled.mutate({ id: target.id, enabled: e.target.checked })}
                  />
                  watch
                </label>
                <Button variant="ghost" size="sm" onClick={() => window.desktop.sessionCapture.openRoom(target.id)}>
                  Open view
                </Button>
                <Button variant="ghost" size="sm" onClick={() => startCapture.mutate(target.id)} disabled={recording}>
                  Record
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${target.displayName}`}
                  onClick={() => removeTarget.mutate(target.id)}
                >
                  <Trash2 size={14} />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageContainer>
  );
}

function ConsentDialog({
  displayName,
  script,
  share,
  onAnswer,
}: {
  displayName: string;
  script: string;
  share: boolean;
  onAnswer: (decision: ConsentDecisionDto) => void;
}): React.JSX.Element {
  return (
    <Dialog open={true}>
      <DialogContent
        title={share ? 'Before recording this share' : `Before recording ${displayName}`}
        description={share ? 'One-time permission, saved per creator.' : 'One-time permission, saved per creator.'}
      >
        <p className="rounded-md border border-border bg-panel p-3 text-sm leading-relaxed text-foreground-secondary">
          {script}
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="danger" onClick={() => onAnswer('no')}>
            No — never record
          </Button>
          <Button variant="secondary" onClick={() => onAnswer('ask-later')}>
            Ask later
          </Button>
          <Button onClick={() => onAnswer('yes')}>Yes, record</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
