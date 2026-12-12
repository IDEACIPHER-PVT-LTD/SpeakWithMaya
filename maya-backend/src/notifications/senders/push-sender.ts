/** One push to send: the app path in `link` opens when the learner taps it. */
export interface PushMessage {
  title: string;
  body: string;
  /** App path, e.g. "/dashboard". Always starts with "/". */
  link: string;
  data?: Record<string, string>;
  /** Seconds the push stays worth delivering; after that the push service and the device drop it. */
  ttlSeconds?: number;
  /** A newer push with the same tag replaces the older one on the device. */
  tag?: string;
}

/** Outcome per device token. `dead` = the token is no longer valid and should be deleted. */
export interface DeviceResult {
  token: string;
  ok: boolean;
  dead: boolean;
}

export interface PushSender {
  send(tokens: string[], msg: PushMessage): Promise<DeviceResult[]>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');
