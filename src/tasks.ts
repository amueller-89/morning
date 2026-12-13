// Google Tasks: read open tasks live, and mark one completed (the only write in the app).

import type { Env } from "./env";
import { googleAccessToken } from "./auth";

const API = "https://tasks.googleapis.com/tasks/v1";

export interface TaskItem {
  id: string;
  list: string;
  listTitle: string;
  title: string;
  notes: string | null;
  due: string | null; // YYYY-MM-DD
  links: { description: string; link: string }[]; // e.g. the Gmail message a task was created from
  webViewLink: string | null;
}

async function call(token: string, path: string, init?: RequestInit): Promise<any> {
  const r = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  if (r.status === 403 && (await r.clone().text()).includes("insufficient")) throw new ScopeMissing();
  if (!r.ok) throw new Error(`Tasks API ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

export class ScopeMissing extends Error {
  constructor() {
    super("Tasks permission missing: sign out and back in");
  }
}

export async function listTasks(env: Env): Promise<TaskItem[]> {
  const token = await googleAccessToken(env);
  const lists = (await call(token, "/users/@me/lists?maxResults=20")).items ?? [];
  const all = await Promise.all(
    lists.map(async (l: any) => {
      const j = await call(token, `/lists/${encodeURIComponent(l.id)}/tasks?showCompleted=false&showHidden=false&maxResults=100`);
      return (j.items ?? [])
        .filter((t: any) => t.title?.trim())
        .map(
          (t: any): TaskItem => ({
            id: t.id,
            list: l.id,
            listTitle: l.title,
            title: t.title,
            notes: t.notes ?? null,
            due: t.due ? t.due.slice(0, 10) : null, // Tasks stores date-only dues as midnight UTC
            links: (t.links ?? []).filter((x: any) => /^https:\/\//.test(x.link ?? "")).map((x: any) => ({ description: x.description || x.type || "Link", link: x.link })),
            webViewLink: /^https:\/\//.test(t.webViewLink ?? "") ? t.webViewLink : null,
          }),
        );
    }),
  );
  return all.flat().sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
}

export async function completeTask(env: Env, list: string, id: string): Promise<void> {
  const token = await googleAccessToken(env);
  await call(token, `/lists/${encodeURIComponent(list)}/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "completed" }),
  });
}
