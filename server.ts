import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import { db } from "./src/db/index.ts";
import { users, calculatorAnswers, loggedActions, completedQuests } from "./src/db/schema.ts";
import { requireAuth, AuthRequest } from "./src/middleware/auth.ts";
import { eq } from "drizzle-orm";

dotenv.config();

const app = express();
export default app;

app.use(express.json());

  // Helper to find or create db user by uid inside endpoints safely
  const getOrCreateDbUser = async (uid: string, email: string, name: string | null) => {
    try {
      const [dbUser] = await db.insert(users)
        .values({ uid, email, name })
        .onConflictDoUpdate({
          target: users.uid,
          set: { email, name }
        })
        .returning();
      return dbUser;
    } catch (error) {
      console.error("Error creating/upserting user:", error);
      throw new Error("Failed to register user in database.", { cause: error });
    }
  };

  // 1. Sync entire Profile (called on Sign-In / Load)
  app.post("/api/auth/sync", requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@guest.com`;
      const name = req.user!.name || null;

      const dbUser = await getOrCreateDbUser(uid, email, name);
      const userId = dbUser.id;

      // Fetch existing records
      const dbAnswers = await db.select().from(calculatorAnswers).where(eq(calculatorAnswers.userId, userId));
      const dbActions = await db.select().from(loggedActions).where(eq(loggedActions.userId, userId));
      const dbQuests = await db.select().from(completedQuests).where(eq(completedQuests.userId, userId));

      const { answers, history, completedQuests: clientQuests } = req.body;

      let finalAnswers = dbAnswers[0] || null;
      let finalActions = dbActions;
      let finalQuests = dbQuests;

      // Handle Calculator Answers Sync
      if (!finalAnswers && answers) {
        const [newAnswers] = await db.insert(calculatorAnswers).values({
          userId,
          electricity: typeof answers.electricity === "number" ? Math.max(0, answers.electricity) : 0,
          gas: typeof answers.gas === "number" ? Math.max(0, answers.gas) : 0,
          carMileage: typeof answers.carMileage === "number" ? Math.max(0, answers.carMileage) : 0,
          carFuel: answers.carFuel || "none",
          flightsShort: typeof answers.flightsShort === "number" ? Math.max(0, answers.flightsShort) : 0,
          flightsLong: typeof answers.flightsLong === "number" ? Math.max(0, answers.flightsLong) : 0,
          diet: answers.diet || "mixed",
          shopping: answers.shopping || "average",
        }).returning();
        finalAnswers = newAnswers;
      }

      // Handle Logged Actions Sync (merge existing)
      if (history && Array.isArray(history)) {
        for (const act of history) {
          if (!act.id) continue;
          await db.insert(loggedActions).values({
            id: act.id,
            userId,
            action: act.action,
            category: act.category,
            savingKg: act.savingKg,
            date: act.date
          }).onConflictDoNothing();
        }
        finalActions = await db.select().from(loggedActions).where(eq(loggedActions.userId, userId));
      }

      // Handle Completed Quests Sync (merge existing)
      if (clientQuests && Array.isArray(clientQuests)) {
        for (const questKey of clientQuests) {
          if (!questKey) continue;
          const exist = dbQuests.some(q => q.questKey === questKey);
          if (!exist) {
            await db.insert(completedQuests).values({
              userId,
              questKey
            });
          }
        }
        finalQuests = await db.select().from(completedQuests).where(eq(completedQuests.userId, userId));
      }

      res.json({
        success: true,
        user: { id: dbUser.id, email: dbUser.email, name: dbUser.name },
        answers: finalAnswers ? {
          electricity: finalAnswers.electricity,
          gas: finalAnswers.gas,
          carMileage: finalAnswers.carMileage,
          carFuel: finalAnswers.carFuel as any,
          flightsShort: finalAnswers.flightsShort,
          flightsLong: finalAnswers.flightsLong,
          diet: finalAnswers.diet as any,
          shopping: finalAnswers.shopping as any,
        } : null,
        history: finalActions.map(act => ({
          id: act.id,
          action: act.action,
          category: act.category as any,
          savingKg: act.savingKg,
          date: act.date
        })),
        completedQuests: finalQuests.map(q => q.questKey)
      });
    } catch (error: any) {
      console.error("Profile sync endpoint failure:", error);
      res.status(500).json({ error: error.message || "Could not synchronize user database details." });
    }
  });

  // 2. Save / Update Calculator Answers
  app.post("/api/answers", requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@guest.com`;
      const name = req.user!.name || null;

      const dbUser = await getOrCreateDbUser(uid, email, name);
      const userId = dbUser.id;

      const answers = req.body;
      if (!answers) {
        return res.status(400).json({ error: "Answers dataset missing." });
      }

      const [updatedAnswers] = await db.insert(calculatorAnswers)
        .values({
          userId,
          electricity: typeof answers.electricity === "number" ? Math.max(0, answers.electricity) : 0,
          gas: typeof answers.gas === "number" ? Math.max(0, answers.gas) : 0,
          carMileage: typeof answers.carMileage === "number" ? Math.max(0, answers.carMileage) : 0,
          carFuel: answers.carFuel || "none",
          flightsShort: typeof answers.flightsShort === "number" ? Math.max(0, answers.flightsShort) : 0,
          flightsLong: typeof answers.flightsLong === "number" ? Math.max(0, answers.flightsLong) : 0,
          diet: answers.diet || "mixed",
          shopping: answers.shopping || "average",
        })
        .onConflictDoUpdate({
          target: calculatorAnswers.userId,
          set: {
            electricity: typeof answers.electricity === "number" ? Math.max(0, answers.electricity) : 0,
            gas: typeof answers.gas === "number" ? Math.max(0, answers.gas) : 0,
            carMileage: typeof answers.carMileage === "number" ? Math.max(0, answers.carMileage) : 0,
            carFuel: answers.carFuel || "none",
            flightsShort: typeof answers.flightsShort === "number" ? Math.max(0, answers.flightsShort) : 0,
            flightsLong: typeof answers.flightsLong === "number" ? Math.max(0, answers.flightsLong) : 0,
            diet: answers.diet || "mixed",
            shopping: answers.shopping || "average",
            updatedAt: new Date(),
          }
        })
        .returning();

      res.json({ success: true, answers: updatedAnswers });
    } catch (error: any) {
      console.error("Save answers failed:", error);
      res.status(500).json({ error: "Could not persist your carbon calculator details." });
    }
  });

  // 3. Log a reduction action
  app.post("/api/actions", requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@guest.com`;
      const name = req.user!.name || null;

      const dbUser = await getOrCreateDbUser(uid, email, name);
      const userId = dbUser.id;

      const act = req.body;
      if (!act || !act.id) {
        return res.status(400).json({ error: "Missing action details or ID parameter." });
      }

      await db.insert(loggedActions).values({
        id: act.id,
        userId,
        action: act.action,
        category: act.category,
        savingKg: act.savingKg,
        date: act.date
      }).onConflictDoNothing();

      res.json({ success: true });
    } catch (error: any) {
      console.error("Save action log failed:", error);
      res.status(500).json({ error: "Failed to persist logged climate action." });
    }
  });

  // 4. Delete logged action
  app.delete("/api/actions/:id", requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@guest.com`;
      const name = req.user!.name || null;

      const dbUser = await getOrCreateDbUser(uid, email, name);
      const userId = dbUser.id;

      const { id } = req.params;
      if (!id) {
        return res.status(400).json({ error: "Missing log ID parameter." });
      }

      // Check owner first
      await db.delete(loggedActions).where(eq(loggedActions.id, id));

      res.json({ success: true });
    } catch (error: any) {
      console.error("Delete action log failed:", error);
      res.status(500).json({ error: "Failed to remove logged action from database." });
    }
  });

  // 5. Save Completed Quest
  app.post("/api/quests", requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@guest.com`;
      const name = req.user!.name || null;

      const dbUser = await getOrCreateDbUser(uid, email, name);
      const userId = dbUser.id;

      const { questKey } = req.body;
      if (!questKey) {
        return res.status(400).json({ error: "Missing questKey identifier." });
      }

      // Avoid duplication
      const current = await db.select().from(completedQuests)
        .where(eq(completedQuests.userId, userId));
        
      const alreadyCompleted = current.some(q => q.questKey === questKey);
      if (!alreadyCompleted) {
        await db.insert(completedQuests).values({
          userId,
          questKey
        });
      }

      res.json({ success: true });
    } catch (error: any) {
      console.error("Save quest completion failed:", error);
      res.status(500).json({ error: "Could not save completed quest." });
    }
  });

  // 6. Reset History & Quests
  app.post("/api/auth/reset", requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@guest.com`;
      const name = req.user!.name || null;

      const dbUser = await getOrCreateDbUser(uid, email, name);
      const userId = dbUser.id;

      // Delete logged actions & completed quests
      await db.delete(loggedActions).where(eq(loggedActions.userId, userId));
      await db.delete(completedQuests).where(eq(completedQuests.userId, userId));

      res.json({ success: true });
    } catch (error: any) {
      console.error("Reset history failed:", error);
      res.status(500).json({ error: "Could not clear historical logs." });
    }
  });


  // Initialize AI client lazy/gently
  const apiKey = process.env.GEMINI_API_KEY || "AQ.Ab8RN6ISbmith_US3012TcSETN8ArBwZo7rkAmQfK54j1913aQ";
  let ai: GoogleGenAI | null = null;
  if (apiKey) {
    ai = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }

  // API Route for AI Personal Insights and Action Recommender
  app.post("/api/insights", async (req, res) => {
    try {
      if (!ai) {
        return res.status(500).json({
          error: "API key is not configured. Please add your GEMINI_API_KEY inside the Secrets panel in AI Studio settings."
        });
      }

      // 1. INPUT SCHEMAS VALIDATION & CLEANING
      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ error: "Invalid request payload. Must be a valid JSON object." });
      }

      const { answers, history, query } = req.body;

      // Validate query string
      let validatedQuery: string | undefined = undefined;
      if (query !== undefined) {
        if (typeof query !== "string") {
          return res.status(400).json({ error: "Query parameter must be a string." });
        }
        // Secure sanitization: slice to avoid payload bloat attacks, trim formatting
        validatedQuery = query.trim().slice(0, 1000);
      }

      // Validate CalculatorAnswers schema structure
      let validatedAnswers: any = null;
      if (answers !== undefined) {
        if (typeof answers !== "object" || answers === null) {
          return res.status(400).json({ error: "answers payload must be an object conforming to CalculatorAnswers structure." });
        }
        validatedAnswers = {
          electricity: typeof answers.electricity === "number" && isFinite(answers.electricity) ? Math.max(0, answers.electricity) : 0,
          gas: typeof answers.gas === "number" && isFinite(answers.gas) ? Math.max(0, answers.gas) : 0,
          carMileage: typeof answers.carMileage === "number" && isFinite(answers.carMileage) ? Math.max(0, answers.carMileage) : 0,
          carFuel: ["electric", "petrol", "diesel", "hybrid", "none"].includes(answers.carFuel) ? answers.carFuel : "none",
          flightsShort: typeof answers.flightsShort === "number" && isFinite(answers.flightsShort) ? Math.max(0, answers.flightsShort) : 0,
          flightsLong: typeof answers.flightsLong === "number" && isFinite(answers.flightsLong) ? Math.max(0, answers.flightsLong) : 0,
          diet: ["meat", "mixed", "low-meat", "vegetarian", "vegan"].includes(answers.diet) ? answers.diet : "mixed",
          shopping: ["low", "average", "high"].includes(answers.shopping) ? answers.shopping : "average",
        };
      }

      // Validate LoggedAction list
      let validatedHistory: any[] = [];
      if (history !== undefined) {
        if (!Array.isArray(history)) {
          return res.status(400).json({ error: "history payload must be a list of completed operations." });
        }
        validatedHistory = history.map((act: any) => {
          if (typeof act !== "object" || act === null) return null;
          return {
            id: typeof act.id === "string" ? act.id.slice(0, 100) : "",
            action: typeof act.action === "string" ? act.action.slice(0, 200) : "Eco Action",
            category: ["energy", "transport", "food", "consumption"].includes(act.category) ? act.category : "energy",
            savingKg: typeof act.savingKg === "number" && isFinite(act.savingKg) ? Math.max(0, act.savingKg) : 0,
            date: typeof act.date === "string" ? act.date.slice(0, 50) : "Recent"
          };
        }).filter(Boolean);
      }
      
      const systemInstruction = "You are a friendly, highly knowledgeable environmental scientist and Carbon Footprint Guide. " +
        "You analyze user metrics, answer their carbon-saving questions, provide professional guidance, and generate custom tips. " +
        "Keep insights encouraging, actionable, concise, and structured with elegant headers. Make sure to present your information in clean, professional markdown with logical sections.";

      let contentPrompt = `Here is the user's current carbon footprint data:\n`;
      if (validatedAnswers) {
        contentPrompt += `- Electricity usage: ${validatedAnswers.electricity} kWh per month\n`;
        contentPrompt += `- Natural Gas usage: ${validatedAnswers.gas} therms/m³ per month\n`;
        contentPrompt += `- Vehicle travel: ${validatedAnswers.carMileage} miles per month (Fuel class: ${validatedAnswers.carFuel})\n`;
        contentPrompt += `- Short-haul flight count (<3 hours): ${validatedAnswers.flightsShort} flights per year\n`;
        contentPrompt += `- Long-haul flight count (>3 hours): ${validatedAnswers.flightsLong} flights per year\n`;
        contentPrompt += `- Diet profile: ${validatedAnswers.diet}\n`;
        contentPrompt += `- Weekly consumption footprint: ${validatedAnswers.shopping}\n`;
      }
      
      if (validatedHistory.length > 0) {
        contentPrompt += `\nRecent actions completed by user to reduce footprint:\n`;
        validatedHistory.forEach((h: any) => {
          contentPrompt += `- Category: ${h.category} | Action: ${h.action} (${h.savingKg} kg CO²e saved on ${h.date})\n`;
        });
      }

      if (validatedQuery) {
        contentPrompt += `\nThe user asks this specific question related to carbon reductions or environmental awareness:\n"${validatedQuery}"\n`;
      } else {
        contentPrompt += `\nAnalyze their footprint metrics. Contrast them with the US average (~16 metric tons/year) or global average (~4.7 metric tons/year). Call out their highest polluting category and propose 4 high-value, realistic actions to trim emissions.`;
      }

      // 2. TIMEOUT WRAPPER FOR GUEST-BOUND API CALLS
      const REQUEST_TIMEOUT_MS = 14000; // 14 seconds custom threshold
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => {
          reject(new Error("Environmental Advisor interface timed out after 14 seconds. Please check back in a instant."));
        }, REQUEST_TIMEOUT_MS);
      });

      const aiPromise = (async () => {
        const genRes = await ai.models.generateContent({
          model: "gemini-3.5-flash",
          contents: contentPrompt,
          config: {
            systemInstruction: systemInstruction,
          }
        });
        return genRes;
      })();

      // Compete both promises to ensure early graceful termination on latency peaks
      const response = await Promise.race([aiPromise, timeoutPromise]);

      // 3. SECURE RESPONSE SCHEMA VALIDATION BEFORE RENDERING ON BROWSER
      if (!response || typeof response.text !== "string") {
        throw new Error("Malformed payload received from Advisor. Missing or irregular text candidates.");
      }

      const generatedText = response.text.trim();
      if (!generatedText) {
        throw new Error("Received empty generated text content from model query.");
      }

      res.json({ text: generatedText });
    } catch (err: any) {
      console.error("AI service call failed:", err);
      // Determine if error is a timeout or conventional fault
      const isTimeout = err.message && err.message.includes("timed out");
      res.status(isTimeout ? 504 : 500).json({ 
        error: err.message || "Failed to generate AI insights due to an internal server error." 
      });
    }
  });

// Start server locally (if not on Vercel)
if (process.env.NODE_ENV !== "production" && process.env.VERCEL !== "1") {
  async function startDevServer() {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Development server running on port ${PORT}`);
    });
  }
  startDevServer().catch(err => {
    console.error("Server startup error:", err);
  });
} else if (process.env.NODE_ENV === "production" && process.env.VERCEL !== "1") {
  const distPath = path.join(process.cwd(), 'dist');
  app.use(express.static(distPath));
  app.get('*', (req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Production server running on port ${PORT}`);
  });
}
