// Vercel serverless function for /team-ai (see rewrites in vercel.json): the team AI of App Hub.
// All logic is in server/teamAi.ts. Keys come from the project's environment variables.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleTeamAi } from '../server/teamAi.js'

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> {
  await handleTeamAi(req, res, process.env)
}
