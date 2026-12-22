export const DISCONNECTED_TERMINAL_MESSAGE =
  'Session disconnected. Press Enter to reconnect.';

export const RECONNECTING_TERMINAL_MESSAGE = 'Reconnecting...';

export type TerminalConnectionState =
  | 'connecting'
  | 'connected'
  | 'disconnected';

export function shouldTriggerReconnectOnInput(
  state: TerminalConnectionState,
  input: string
): boolean {
  return state === 'disconnected' && (input === '\r' || input === '\n');
}
