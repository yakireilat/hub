import type { ActResult, AutomationsPayload, ContainersPayload, UpdatePrefs, UpdateReview, UpdatesPayload, CalendarPayload, Command, InboxPayload, MediaPayload, NewEventInput, NewTokenInput, NodesPayload, ServiceInput, ServiceSuggestion, ServicesPayload, ServiceView, TodayView, TokensPayload } from "@hub/core";

export type SaveResult = ActResult & { service?: ServiceView; errors?: Record<string, string> };

/** What the UI may ask of the hub. Server mode answers over /api/v1; the demo answers in the browser. */
export interface HubClient {
  today(): Promise<TodayView>;
  commands(): Promise<Command[]>;
  act(itemId: string, actionId: string): Promise<ActResult>;
  capture(text: string): Promise<ActResult>;
  services(): Promise<ServicesPayload>;
  inbox(): Promise<InboxPayload>;
  /** Media requests from Seerr: waiting and past. */
  media(): Promise<MediaPayload>;
  /** The week containing `start` (YYYY-MM-DD), default this week. */
  calendar(start?: string): Promise<CalendarPayload>;
  createEvent(input: NewEventInput): Promise<ActResult>;
  updateEvent(id: string, input: NewEventInput): Promise<ActResult>;
  deleteEvent(id: string): Promise<ActResult>;
  disconnectCalendar(): Promise<ActResult>;
  /** Where the browser goes to connect Google, or null where that isn't possible (the demo). */
  calendarConnectHref: string | null;
  snooze(itemId: string, until: number): Promise<ActResult>;
  unsnooze(itemId: string): Promise<ActResult>;
  /** n8n workflows with today's runs. */
  automations(): Promise<AutomationsPayload>;
  setWorkflowActive(id: string, active: boolean): Promise<ActResult>;
  /** Node tiles: tailnet presence and node-exporter metrics per machine. */
  nodes(): Promise<NodesPayload>;
  /** Smart add: a suggestion for a typed name or address. Throws with a readable message on bad input. */
  detectService(input: string): Promise<ServiceSuggestion>;
  addService(input: ServiceInput): Promise<SaveResult>;
  updateService(id: string, input: ServiceInput): Promise<SaveResult>;
  removeService(id: string): Promise<ActResult>;
  restoreService(id: string): Promise<ActResult>;
  containers(): Promise<ContainersPayload>;
  /** The last 300 log lines, as text. */
  containerLogs(node: string, name: string): Promise<string>;
  restartContainer(node: string, name: string): Promise<ActResult>;
  /** Pinned images, newer versions from the last registry check, and how each is watched. */
  updates(): Promise<UpdatesPayload>;
  /** Starts a registry check; the answer says checking: true until it's done. */
  checkUpdates(): Promise<UpdatesPayload>;
  setUpdatePrefs(repo: string, prefs: Partial<UpdatePrefs>): Promise<ActResult>;
  /** Sends the weekly email ("Your week") now, marked as a test. */
  sendUpdatesTest(): Promise<ActResult>;
  /** What updating an image would do, and what blocks it. Takes a few seconds: it asks the nodes. */
  reviewUpdate(image: string): Promise<UpdateReview>;
  /** Starts updating an image when its review passes; `updates()` follows it. */
  applyUpdate(image: string): Promise<ActResult>;
  /** Settings → API: tokens and the audit log. People only. */
  tokens(): Promise<TokensPayload>;
  /** The answer carries the token itself, once. */
  createToken(input: NewTokenInput): Promise<ActResult & { token?: string }>;
  revokeToken(id: string): Promise<ActResult>;
}
