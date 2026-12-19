import { describe, expect, it, vi } from 'vitest';
import { nativeModelFetch } from './transport';
import { friendlyTaskError } from './provider-errors';
import type { NativeMobile } from './native';

describe('included access', () => {
  it('sends one task id with every call and reports the free tasks left', async () => {
    const requestModel = vi.fn(async () => ({
      status: 200,
      body: '{}',
      headers: { 'content-type': 'application/json', 'x-bulle-remaining': '7' },
    }));
    const onRemaining = vi.fn();
    const send = nativeModelFetch({ requestModel } as unknown as NativeMobile, () => true, {
      route: 'included',
      turn: 'task-0001',
      onRemaining,
    });
    await send('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' });
    await send('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' });
    expect(requestModel).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ route: 'included', turn: 'task-0001' }),
    );
    expect(requestModel).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ route: 'included', turn: 'task-0001' }),
    );
    expect(onRemaining).toHaveBeenLastCalledWith(7);
  });
  it('explains a used-up allowance and gateway refusals in plain words', () => {
    expect(
      friendlyTaskError('402 {"error":"trial_exhausted","limit":20,"remaining":0}', 'anthropic'),
    ).toMatch(/used your free BulleBrowser research tasks/);
    expect(friendlyTaskError('402 {"error":"capacity"}', 'anthropic')).toMatch(/at capacity/);
    expect(friendlyTaskError('503 {"error":"gateway_unconfigured"}', 'openai')).toMatch(
      /not available/,
    );
  });
});
