import { describe, expect, it } from 'vitest';
import { MonitoringService } from './service';
import type { MonitoringRepo } from '@rekordly/database';
import type { NotificationService } from '../services/notification-service';

/**
 * ponytail: regression tests for the 2026-12-05 monitoring stall.
 *
 * Verified production incident: with the network flaking, live checks hung
 * in connect/DNS limbo. The scheduler dispatched a fresh batch every tick
 * without counting in-flight checks, so every monitor entered `checking`
 * within ~25s and `due()` went permanently empty — ZERO checks for 11+
 * minutes, and a creator added mid-stall waited 10m41s for its first check.
 * On top, the Chaturbate plugin answered transport failures with a plain
 * `isLive: false`, flipping live creators to offline on every blip.
 */
describe('MonitoringService stall safety', () => {
  function makeHarness(opts: {
    checkTimeoutMs: number;
    /** Per-creator getLiveStatus implementation. */
    getLiveStatus: (creatorId: string) => Promise<{ isLive: boolean; unknown?: boolean }>;
  }) {
    const repo = {
      create: () => undefined,
      update: () => undefined,
      remove: () => undefined,
      setState: () => undefined,
      setError: () => undefined,
      incrementAttempts: () => undefined,
      setLastCheck: () => undefined,
      list: () => [],
    } as unknown as MonitoringRepo;
    const notifications = { send: () => undefined } as unknown as NotificationService;
    const logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      child: () => logger,
    };
    const checks: Array<{ creatorId: string; at: number }> = [];
    const plugin = {
      status: { state: 'ready' },
      capabilities: {
        liveDetection: {
          getLiveStatus: async (creatorId: string) => {
            checks.push({ creatorId, at: Date.now() });
            return opts.getLiveStatus(creatorId);
          },
        },
      },
    };
    const service = new MonitoringService({
      repo,
      pluginManager: { get: () => ({ instance: plugin, record: { manifest: { id: 'p' } } }) },
      notifications,
      logger,
      baseIntervalMs: 300_000,
      checkTimeoutMs: opts.checkTimeoutMs,
    } as unknown as ConstructorParameters<typeof MonitoringService>[0]);
    return { service, checks };
  }

  it(
    'new creator is checked within seconds even while existing checks are slow',
    { timeout: 60_000 },
    async () => {
      const { service, checks } = makeHarness({
        checkTimeoutMs: 90_000,
        // Slow checks (300ms each) keep all slots busy between ticks.
        getLiveStatus: async () => {
          await new Promise((r) => setTimeout(r, 300));
          return { isLive: false };
        },
      });
      await service.start();

      for (let i = 0; i < 8; i++) service.addCreator(`p:existing${i}`, 'p', 300_000);
      await new Promise((r) => setTimeout(r, 2000));

      const addedAt = Date.now();
      service.addCreator('p:newcreator', 'p', 300_000);

      let firstNewCheck: number | undefined;
      for (let i = 0; i < 30 && firstNewCheck === undefined; i++) {
        const c = checks.find((x) => x.creatorId === 'p:newcreator');
        if (c !== undefined) firstNewCheck = c.at;
        else await new Promise((r) => setTimeout(r, 500));
      }
      const latencySec = firstNewCheck !== undefined ? (firstNewCheck - addedAt) / 1000 : -1;
      expect(firstNewCheck).toBeDefined();
      // The scheduler ticks every 5s; a busy slot pool may add one slow
      // check of wait. Well under a minute — the incident waited 10m41s.
      expect(latencySec).toBeLessThanOrEqual(15);
      await service.stop();
    },
  );

  it(
    'a hung check releases its slot via the timeout and the queue keeps flowing',
    { timeout: 60_000 },
    async () => {
      const hung = new Set<string>();
      const { service, checks } = makeHarness({
        checkTimeoutMs: 1_000,
        getLiveStatus: async (creatorId) => {
          if (creatorId === 'p:hung') {
            hung.add(creatorId);
            // Never resolves — the old code wedged the whole monitor on this.
            return new Promise(() => undefined);
          }
          return { isLive: true };
        },
      });
      await service.start();

      service.addCreator('p:hung', 'p', 300_000);
      await new Promise((r) => setTimeout(r, 1500)); // hung check dispatched + timed out
      service.addCreator('p:healthy', 'p', 300_000);

      // The healthy creator must still be checked even though `p:hung` is
      // wedged forever.
      let healthyChecks = 0;
      for (let i = 0; i < 30; i++) {
        healthyChecks = checks.filter((c) => c.creatorId === 'p:healthy').length;
        if (healthyChecks > 0) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      expect(hung.size).toBe(1); // the hung check ran exactly once
      expect(healthyChecks).toBeGreaterThan(0);
      await service.stop();
    },
  );
});
