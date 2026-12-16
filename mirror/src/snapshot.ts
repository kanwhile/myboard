/**
 * What a board sends (ADR-0003 whitelist): the machine name, when it was sent,
 * and per open todo only id, type, title, ระบบ code, Ticket ref, Agent name,
 * blocking and created time. Anything else in the body is dropped here, so
 * even a board that sends more never gets it stored.
 */

export const TODO_TYPES = ["secret", "login", "decision", "approve", "manual"] as const;
export type TodoType = (typeof TODO_TYPES)[number];

export type MirrorTodo = {
  id: number;
  type: TodoType;
  title: string;
  project: string | null;
  ticket: string | null;
  agent: string | null;
  blocking: boolean;
  createdAt: string;
};

export type Snapshot = { machine: string; sentAt: string; todos: MirrorTodo[] };

const MAX_TODOS = 500;

export function parseSnapshot(body: unknown): Snapshot {
  const raw = record(body, "snapshot");
  if (!Array.isArray(raw.todos) || raw.todos.length > MAX_TODOS) {
    throw new Error(`todos ต้องเป็นรายการ (ไม่เกิน ${MAX_TODOS})`);
  }
  return {
    machine: text(raw.machine, "machine", 100),
    sentAt: time(raw.sentAt, "sentAt"),
    todos: raw.todos.map((t, i) => parseTodo(t, `todos[${i}]`)),
  };
}

function parseTodo(value: unknown, at: string): MirrorTodo {
  const raw = record(value, at);
  if (!Number.isInteger(raw.id)) throw new Error(`${at}.id ต้องเป็นตัวเลข`);
  if (!TODO_TYPES.includes(raw.type as TodoType)) throw new Error(`${at}.type ไม่รู้จัก`);
  if (typeof raw.blocking !== "boolean") throw new Error(`${at}.blocking ต้องเป็น true / false`);
  return {
    id: raw.id as number,
    type: raw.type as TodoType,
    title: text(raw.title, `${at}.title`, 200),
    project: optionalText(raw.project, `${at}.project`, 32),
    ticket: optionalText(raw.ticket, `${at}.ticket`, 40),
    agent: optionalText(raw.agent, `${at}.agent`, 100),
    blocking: raw.blocking,
    createdAt: time(raw.createdAt, `${at}.createdAt`),
  };
}

function record(value: unknown, at: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${at} ต้องเป็น object`);
  return value as Record<string, unknown>;
}

function text(value: unknown, at: string, max: number): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`ต้องระบุ ${at}`);
  return value.trim().slice(0, max);
}

function optionalText(value: unknown, at: string, max: number): string | null {
  return value === null || value === undefined || value === "" ? null : text(value, at, max);
}

function time(value: unknown, at: string): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw new Error(`${at} ต้องเป็นเวลาแบบ ISO`);
  return new Date(value).toISOString();
}
