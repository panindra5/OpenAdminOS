import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RunContext, WritePlan } from "@openadminos/agent-sdk";
import {
  agentTemplateToModule,
  parseAgentTemplate,
  runAgentTemplateApply,
  runAgentTemplatePlan,
} from "../../../packages/runtime/src/agent-template.js";
import type { PreviewState, PreviewUser, Review, SimulationRun } from "./contracts.js";

const users: PreviewUser[] = [
  { id: "12345678-1234-4234-8234-123456789abc", displayName: "Alex Morgan", userPrincipalName: "alex.morgan@example.test" },
  { id: "22345678-1234-4234-8234-123456789abc", displayName: "Sam Rivera", userPrincipalName: "sam.rivera@example.test" },
];

export function previewDataFolder(): string {
  const override = process.env.OPENADMINOS_ELECTROBUN_PREVIEW_DATA;
  if (override) {
    if (!isAbsolute(override)) throw new Error("Use an absolute path for the preview data folder.");
    return override;
  }
  const home = homedir();
  const appData = process.platform === "darwin"
    ? join(home, "Library", "Application Support")
    : process.platform === "win32"
      ? process.env.LOCALAPPDATA || join(home, "AppData", "Local")
      : process.env.XDG_DATA_HOME || join(home, ".local", "share");
  return join(appData, "OpenAdminOS Electrobun Preview");
}

export function createPreviewWorkflow(dataFolder: string, manifestSource: string) {
  let database: DatabaseSync | undefined;
  let target: { id: string; user: PreviewUser; plan: WritePlan } | undefined;
  let manifest: ReturnType<typeof parseAgentTemplate> | undefined;

  function db(): DatabaseSync {
    if (database) return database;
    mkdirSync(dataFolder, { mode: 0o700, recursive: true });
    const file = join(dataFolder, "preview.db");
    const opened = new DatabaseSync(file);
    try {
      if (process.platform !== "win32") chmodSync(file, 0o600);
      opened.exec(`
        CREATE TABLE IF NOT EXISTS simulations (
          id TEXT PRIMARY KEY, account TEXT NOT NULL, finishedAt TEXT NOT NULL
        )
      `);
    } catch (error) {
      opened.close();
      throw error;
    }
    database = opened;
    return database;
  }

  function load(): PreviewState {
    const runs = db().prepare(
      "SELECT id, account, finishedAt FROM simulations ORDER BY finishedAt DESC, rowid DESC LIMIT 10",
    ).all() as unknown as SimulationRun[];
    return { dataFolder, users, runs };
  }

  function prepare(user: PreviewUser, applying: boolean) {
    const template = manifest ??= parseAgentTemplate(manifestSource);
    const context: RunContext = {
      agent: agentTemplateToModule(template),
      settings: { userId: user.id },
      providerId: "ollama",
      realWrites: applying,
      graph: {
        async listManagedDevices() { throw new Error("Device management is outside this preview."); },
        async retireManagedDevice() { throw new Error("Device retirement is outside this preview."); },
        async request(input) {
          const path = `/users/${user.id}`;
          if (input.method === "GET" && input.path === path) return { ...user, userType: "Member" };
          if (applying && input.method === "POST" && input.path === `${path}/revokeSignInSessions`) {
            return { value: true };
          }
          throw new Error("This Graph operation is outside the synthetic tenant workflow.");
        },
      },
      llm: {
        available: true,
        async complete() { return { text: "The user must sign in again. Revocation can take several minutes.", model: "fixture" }; },
        async *stream() { throw new Error("The synthetic explanation is available as a single response."); },
      },
      log() {},
      async step(_label, _detail, run) { return run(); },
    };
    return { template, context };
  }

  return {
    load,
    async review(userId: string): Promise<Review> {
      target = undefined;
      const user = users.find(candidate => candidate.id === userId);
      if (!user) throw new Error("Choose a member of the synthetic organization, then review the change again.");
      const { template, context } = prepare(user, false);
      const plan = await runAgentTemplatePlan(template, context);
      const action = plan.actions[0];
      if (plan.actions.length !== 1 || !action) throw new Error("The preview expects one proposed action. Check the agent manifest and restart.");
      const id = randomUUID();
      target = { user, plan, id };
      return { id, label: action.label, description: action.description, phrase: plan.confirmationPhrase };
    },
    async apply({ id, phrase }: { id: string; phrase: string }): Promise<PreviewState> {
      const reviewed = target;
      if (!reviewed || id !== reviewed.id) throw new Error("This review has expired. Review the change again.");
      if (phrase !== reviewed.plan.confirmationPhrase) throw new Error("Type the displayed phrase to confirm the simulation.");
      target = undefined;
      const { template, context: planning } = prepare(reviewed.user, false);
      const fresh = await runAgentTemplatePlan(template, planning);
      if (JSON.stringify(fresh) !== JSON.stringify(reviewed.plan)) {
        throw new Error("The proposed action changed. Review the new action before confirming.");
      }
      const { context: applying } = prepare(reviewed.user, true);
      const result = await runAgentTemplateApply(template, applying, reviewed.plan);
      if ((result.result as { successCount?: number } | undefined)?.successCount !== 1) {
        throw new Error("The synthetic Graph operation failed. Review the change and try again.");
      }
      db().prepare("INSERT INTO simulations (id, account, finishedAt) VALUES (?, ?, ?)")
        .run(id, reviewed.user.userPrincipalName, new Date().toISOString());
      return load();
    },
    close() { database?.close(); },
  };
}
