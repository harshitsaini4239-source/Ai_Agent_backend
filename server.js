import express from "express";
import cors from "cors";
import { ENV } from "./src/config/env.js";
import { connectDB } from "./src/config/db.js";
import leadsRouter from "./src/modules/leads/leads.routes.js";

const app = express();

// Middlewares
app.use(cors({ origin: "*" }));
app.use(express.json());

// Routes
app.use("/api/leads", leadsRouter);

// Health Route
app.get("/health", (req, res) => {
  res.json({ status: "OK", server: "ECURVE AI Backend" });
});

// Server Start
app.listen(ENV.PORT, async () => {
  console.log(`\n🚀 [BACKEND ONLINE] running on http://localhost:${ENV.PORT}`);
  await connectDB();
});
