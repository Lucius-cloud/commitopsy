import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";

import { db } from "./db/client.js";
import { loadConfig } from "./config.js";
import { ensurePersonalWorkspace } from "./workspaces/ensure-personal-workspace.js";

const config = loadConfig();

export const auth = betterAuth({
  appName: "Commitopsy",

  baseURL: config.BETTER_AUTH_URL,

  secret: config.BETTER_AUTH_SECRET,

  trustedOrigins: [config.BETTER_AUTH_URL],

  databaseHooks: {
  user: {
    create: {
      after: async (createdUser) => {
        await ensurePersonalWorkspace(createdUser.id);
      }
    }
  },

  session: {
    create: {
      after: async (createdSession) => {
        await ensurePersonalWorkspace(createdSession.userId);
      }
    }
  }
},

  database: drizzleAdapter(db, {
    provider: "pg"
  }),

  socialProviders: {
    github: {
      clientId: config.GITHUB_CLIENT_ID,
      clientSecret: config.GITHUB_CLIENT_SECRET
    }
  },

  emailAndPassword: {
    enabled: false
  }
});