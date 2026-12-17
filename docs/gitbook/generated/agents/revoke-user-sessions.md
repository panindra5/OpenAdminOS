---
title: "Revoke user sign-in sessions"
description: "Review and revoke sign-in sessions for one selected Entra member user."
---


# Revoke user sign-in sessions

Review and revoke sign-in sessions for one selected Entra member user.

## Classification

| Field | Value |
| --- | --- |
| Agent ID | `revoke-user-sessions` |
| Version | `0.1.0` |
| Mode | `write` |
| Tier | `agent` |
| Category | `policies` |
| Required Entra tier | `free` |
| Preferred model | `not pinned` |
| Minimum app version | `0.8.2-nightly.20261217000000` |
| Author | OpenAdminOS · verified |
| Last changed | unknown · `unknown` |

## Execution

This agent runs through the host-side Agent Template interpreter.

## Tenant Data Access

| Step | Graph call | Scopes |
| --- | --- | --- |
| Verify selected user | `GET /users/{{ selected_id.output }}` | `User.Read.All` |

## Graph Scopes

- `User.Read.All`
- `User.RevokeSessions.All`

## Write Behavior

At most 1 actions per run (manifest limit). Plans above the limit fail before confirmation and are checked again before any changes are applied.

| Step | Action | Confirmation | Scopes |
| --- | --- | --- | --- |
| Revoke sign-in sessions | Graph write | `REVOKE 1 USER SESSION` | `User.RevokeSessions.All` |

Write agents always pause for confirmation in OpenAdminOS. Destructive operations require the typed confirmation phrase shown by the app.

## LLM Use

| Step | Settings |
| --- | --- |
| Explain session revocation | temperature 0.1 · max tokens 100 |

## Settings

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `userId` | string | None | Select one member user in the active organization. |

## Source

- [Agent source](https://github.com/OpenAdminOS/OpenAdminOS/tree/main/agents/revoke-user-sessions)
- [Manifest](https://github.com/OpenAdminOS/OpenAdminOS/blob/main/agents/revoke-user-sessions/manifest.yaml)
