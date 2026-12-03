export interface ComparisonSample {
  id: string;
  label: string;
  subtitle: string;
  leftName: string;
  rightName: string;
  left: string;
  right: string;
}

export const SAMPLES: ComparisonSample[] = [
  {
    id: "release",
    label: "Release notes",
    subtitle: "Moved section + prose edits",
    leftName: "release-2.3-draft.md",
    rightName: "release-2.3-final.md",
    left: `# Cadence 2.3 release notes

We are excited to introduce Cadence 2.3 — a major milestone in reporting speed and export clarity. This release brings a number of improvements across the workspace.

## What's new

- Dashboards load much faster than before.
- You can now export reports as PDF files.
- A new dark theme is available in the settings.
- Teams can have up to 10 members on the starter plan.

## Bug fixes

- Fixed a bug where notifications were sent twice.
- Fixed an issue with login on Safari.
- Resolved a crash when opening empty workspaces.

## Upgrading

To upgrade, simply download the new installer from our website.
Your existing local projects will be migrated automatically the first time you open them.

If you run into any problems please contact support.`,
    right: `# Cadence 2.3 release notes

Cadence 2.3 brings faster dashboards, CSV export, and room for bigger teams on the starter plan.

## Upgrading

To upgrade, download the new installer from our website.
Your existing local projects will be migrated automatically the first time you open them.

## What's new

- Dashboards now load up to 3x faster than before.
- You can export reports as PDF or CSV files.
- A new dark theme is available in Settings -> Appearance.
- Teams can have up to 25 members on the starter plan.
- Keyboard shortcuts for the most common actions.

## Bug fixes

- Fixed a bug where notifications were sent twice.
- Fixed an issue with login on Safari 17.
- Resolved a crash when opening empty workspaces.
- Reports no longer lose their filters after a refresh.

If you run into any problems, please contact support@cadence.example.`,
  },
  {
    id: "typescript",
    label: "TypeScript API",
    subtitle: "Word & typo precision",
    leftName: "api-client.ts (before)",
    rightName: "api-client.ts (after)",
    left: `import { Logger } from "./logger";

const BASE_URL = "https://api.example.com/v1";

export async function fetchUser(id: string): Promise<User> {
  const response = await fetch(BASE_URL + "/users/" + id);
  if (response.status != 200) {
    throw new Error("Request failed");
  }
  return response.json();
}

export async function fetchUsers(ids: string[]): Promise<User[]> {
  const users: User[] = [];
  for (const id of ids) {
    const user = await fetchUser(id);
    users.push(user);
  }
  return users;
}

export function logFailure(error: Error) {
  Logger.log("api error: " + error.message);
}`,
    right: `import { Logger } from "./logger";
import { retry } from "./retry";

const BASE_URL = process.env.API_URL ?? "https://api.example.com/v1";

export async function fetchUser(id: string): Promise<User> {
  const response = await retry(() => fetch(\`\${BASE_URL}/users/\${id}\`));
  if (!response.ok) {
    throw new ApiError(response.status, \`Request failed for user \${id}\`);
  }
  return response.json();
}

export async function fetchUsers(ids: string[]): Promise<User[]> {
  return Promise.all(ids.map((id) => fetchUser(id)));
}

export function logFailure(error: Error) {
  Logger.error(\`api error: \${error.message}\`);
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}`,
  },
  {
    id: "config",
    label: "Docker config",
    subtitle: "Line-by-line infra audit",
    leftName: "docker-compose.prod.yml",
    rightName: "docker-compose.v2.yml",
    left: `services:
  postgres:
    image: postgres:15-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: ledger
      POSTGRES_USER: app
    volumes:
      - pgdata:/var/lib/postgresql/data
    ports:
      - "5432:5432"

  worker:
    image: ghcr.io/cadence/worker:2.1.4
    depends_on:
      - postgres
    environment:
      LOG_LEVEL: info
      CONCURRENCY: "4"`,
    right: `services:
  postgres:
    image: postgres:16.4-alpine
    restart: always
    environment:
      POSTGRES_DB: ledger
      POSTGRES_USER: app
      POSTGRES_INITDB_ARGS: "--data-checksums"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d ledger"]
      interval: 10s
      retries: 5

  worker:
    image: ghcr.io/cadence/worker:2.3.0
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      LOG_LEVEL: warn
      CONCURRENCY: "8"`,
  },
];
