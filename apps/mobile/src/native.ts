import type { ModelRoute } from './ai-sharing';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { ConnectorDefinition, TabSummary } from '@bullebrowser/agent-core';

export interface MobileState {
  browsing: boolean;
  files: boolean;
  externalApps: boolean;
  enabledConnectors: string[];
  customConnectors: ConnectorDefinition[];
  hasKeyAnthropic: boolean;
  hasKeyOpenai: boolean;
}
export interface AgeEligibility {
  status:
    | 'required'
    | 'selfDeclarationRequired'
    | 'eligible'
    | 'notEligible'
    | 'declined'
    | 'unavailable';
  method: 'apple' | 'selfDeclaration' | 'unknown';
}
export interface NativeMobile {
  getState(): Promise<MobileState>;
  getAgeEligibility(): Promise<AgeEligibility>;
  requestAgeEligibility(): Promise<AgeEligibility>;
  declareAdult(input: { isAdult: boolean }): Promise<AgeEligibility>;
  invalidateAgeEligibility(): Promise<AgeEligibility>;
  addListener(
    event: 'ageEligibilityChanged',
    listener: (state: AgeEligibility) => void,
  ): Promise<PluginListenerHandle>;
  /** A tab navigated, finished loading, closed or was reloaded by the system. */
  addListener(event: 'tabsChanged', listener: () => void): Promise<PluginListenerHandle>;
  setAccess(input: {
    capability: 'browsing' | 'files' | 'externalApps';
    enabled: boolean;
  }): Promise<void>;
  setConnectors(input: { enabled: string[]; custom: ConnectorDefinition[] }): Promise<void>;
  setKey(input: { provider: 'anthropic' | 'openai'; key: string }): Promise<void>;
  requestModel(input: {
    provider: 'anthropic' | 'openai';
    route: ModelRoute;
    body: string;
    requestId: string;
    /** Anthropic beta feature list; native validates it and ignores every other header. */
    beta?: string;
    /** One id per user task, so included access counts a task once however many calls it makes. */
    turn?: string;
  }): Promise<{ status: number; body: string; headers?: Record<string, string> }>;
  cancelModel(input: { requestId: string }): Promise<void>;
  browser(input: {
    action: string;
    tabId?: string;
    url?: string;
    script?: string;
  }): Promise<{ tabs?: TabSummary[]; tab?: TabSummary; value?: unknown }>;
  viewport(input: {
    x: number;
    y: number;
    width: number;
    height: number;
    visible: boolean;
  }): Promise<void>;
  clearBrowserData(): Promise<void>;
  /** Android: opens the system picker; native keeps the chosen file until takePickedFile. */
  pickTextFile(): Promise<{ picked: boolean }>;
  /** Android: the chosen file, once, only while eligible with file access on. */
  takePickedFile(): Promise<{ name?: string; text?: string }>;
  openExternal(input: { url: string }): Promise<void>;
}
export const Mobile = registerPlugin<NativeMobile>('MobileAgent');
export const isNative = Capacitor.isNativePlatform();
export const isAndroid = Capacitor.getPlatform() === 'android';
export const isIOS = Capacitor.getPlatform() === 'ios';
