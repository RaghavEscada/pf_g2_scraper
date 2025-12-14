import "dotenv/config";
import express, { Request, Response } from "express";
import { Server } from "socket.io";
import { createServer } from "http";
import { Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

app.use(express.json());
app.use(express.static("public"));
app.set("view engine", "ejs");

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

interface CompanyData {
  companyName: string;
  website: string;
  ceoFirstName: string;
  ceoLastName: string;
  ceoLinkedIn: string;
  ceoLinkedInHandle: string;
  ceoTwitter: string;
  ceoTwitterHandle: string;
  companyLinkedIn: string;
  companyLinkedInHandle: string;
  companyTwitter: string;
  companyTwitterHandle: string;
  g2Rating: string;
  g2Reviews: string;
}

let isScrapingActive = false;
const activeScrapingSessions = new Map<string, { stagehand: any; shouldStop: boolean }>();

// Routes
app.get("/", (req: Request, res: Response) => {
  res.render("index");
});

// Helper functions
function extractLinkedInHandle(url: string): string {
  if (!url) return "";
  const match = url.match(/linkedin\.com\/(in|company)\/([^\/\?]+)/);
  return match ? match[2] : "";
}

function extractTwitterHandle(url: string): string {
  if (!url) return "";
  const match = url.match(/(?:twitter|x)\.com\/([^\/\?]+)/);
  return match ? '@' + match[1] : "";
}

// Scraping functions
async function scrapeG2ProductCards(
  stagehand: any, 
  url: string, 
  maxProducts: number, 
  socketId: string
): Promise<any[]> {
  io.to(socketId).emit("log", { type: "info", message: `📊 Scraping G2: ${url}` });
  
  const page = stagehand.context.pages()[0];
  await page.goto(url);
  await wait(5000);

  // Scroll to load all products
  io.to(socketId).emit("log", { type: "info", message: "📜 Loading products..." });
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => window.scrollBy(0, 1500));
    await wait(1500);
  }

  // Extract companies
  io.to(socketId).emit("log", { type: "info", message: "🔍 Extracting companies..." });
  
  const data = await stagehand.extract(
    `Extract ALL software products on this page (up to ${maxProducts}). For each:
    - Exact company/product name
    - Company website URL (e.g., https://gong.io, NOT G2 links)
    - Star rating (e.g., "4.8 out of 5")
    - Review count (e.g., "6,419")
    
    IMPORTANT: Website must be the actual company site, not g2.com`,
    z.object({
      companies: z.array(z.object({
        name: z.string(),
        website: z.string(),
        rating: z.string().optional(),
        reviews: z.string().optional(),
      }))
    })
  );

  // Filter valid companies
  const validCompanies = data.companies.filter((c: any) => 
    c.website && 
    c.website.startsWith('http') && 
    !c.website.includes('g2.com') &&
    !c.website.match(/^\d+-\d+$/)
  );

  io.to(socketId).emit("log", { 
    type: "success", 
    message: `✅ Found ${validCompanies.length} valid companies` 
  });
  
  return validCompanies;
}

async function extractFromWebsite(
  stagehand: any, 
  companyName: string, 
  websiteUrl: string, 
  socketId: string
): Promise<any> {
  io.to(socketId).emit("log", { type: "info", message: `  🌐 ${websiteUrl}` });
  
  const result = {
    ceoFirstName: "",
    ceoLastName: "",
    ceoLinkedIn: "",
    ceoTwitter: "",
    companyLinkedIn: "",
    companyTwitter: "",
  };
  
  try {
    const page = stagehand.context.pages()[0];
    await page.goto(websiteUrl, { timeout: 20000 });
    await wait(3000);
    
    // Extract from homepage
    const info = await stagehand.extract(
      `Find information about ${companyName}:
      
      CEO/Founder:
      - First name, last name
      - LinkedIn URL (https://linkedin.com/in/...)
      - Twitter/X URL (https://twitter.com/... or https://x.com/...)
      
      Company:
      - LinkedIn page (https://linkedin.com/company/...)
      - Twitter/X account (https://twitter.com/... or https://x.com/...)
      
      Look for: footer, header, about section, team section, social icons.
      Extract full URLs only.`,
      z.object({
        ceoFirstName: z.string().optional(),
        ceoLastName: z.string().optional(),
        ceoLinkedIn: z.string().optional(),
        ceoTwitter: z.string().optional(),
        companyLinkedIn: z.string().optional(),
        companyTwitter: z.string().optional(),
      })
    );

    Object.assign(result, info);

    if (info.ceoFirstName && info.ceoLastName) {
      io.to(socketId).emit("log", { 
        type: "success", 
        message: `  ✅ CEO: ${info.ceoFirstName} ${info.ceoLastName}` 
      });
    }

    // Try About/Team page if CEO not found
    if (!info.ceoFirstName || !info.companyLinkedIn) {
      const aboutLinks = await stagehand.observe(
        "Find About, Team, Leadership, Company, or Contact page links"
      );

      if (aboutLinks && aboutLinks.length > 0) {
        try {
          io.to(socketId).emit("log", { type: "info", message: `  🔍 Checking About page...` });
          
          await stagehand.act(`Click on ${aboutLinks[0]}`);
          await wait(3000);

          const moreInfo = await stagehand.extract(
            `Find ${companyName} information:
            - CEO/Founder: first name, last name, LinkedIn, Twitter
            - Company: LinkedIn page, Twitter account
            
            Extract full URLs.`,
            z.object({
              ceoFirstName: z.string().optional(),
              ceoLastName: z.string().optional(),
              ceoLinkedIn: z.string().optional(),
              ceoTwitter: z.string().optional(),
              companyLinkedIn: z.string().optional(),
              companyTwitter: z.string().optional(),
            })
          );

          // Merge (don't overwrite existing)
          if (moreInfo.ceoFirstName && !result.ceoFirstName) result.ceoFirstName = moreInfo.ceoFirstName;
          if (moreInfo.ceoLastName && !result.ceoLastName) result.ceoLastName = moreInfo.ceoLastName;
          if (moreInfo.ceoLinkedIn && !result.ceoLinkedIn) result.ceoLinkedIn = moreInfo.ceoLinkedIn;
          if (moreInfo.ceoTwitter && !result.ceoTwitter) result.ceoTwitter = moreInfo.ceoTwitter;
          if (moreInfo.companyLinkedIn && !result.companyLinkedIn) result.companyLinkedIn = moreInfo.companyLinkedIn;
          if (moreInfo.companyTwitter && !result.companyTwitter) result.companyTwitter = moreInfo.companyTwitter;

          if (moreInfo.ceoFirstName && moreInfo.ceoLastName) {
            io.to(socketId).emit("log", { 
              type: "success", 
              message: `  ✅ CEO: ${moreInfo.ceoFirstName} ${moreInfo.ceoLastName}` 
            });
          }
        } catch (err) {
          io.to(socketId).emit("log", { type: "warning", message: `  ⚠️  Could not access About page` });
        }
      }
    }

    return result;

  } catch (error: any) {
    io.to(socketId).emit("log", { 
      type: "error", 
      message: `  ❌ ${error.message.substring(0, 50)}` 
    });
    return result;
  }
}

async function searchGoogleForCEO(
  stagehand: any, 
  companyName: string, 
  socketId: string
): Promise<any> {
  io.to(socketId).emit("log", { type: "info", message: `  🔎 Google search...` });
  
  const result = {
    ceoFirstName: "",
    ceoLastName: "",
    ceoLinkedIn: "",
    companyLinkedIn: "",
    companyTwitter: "",
  };

  try {
    const page = stagehand.context.pages()[0];
    
    // Direct Google search URL
    const query = encodeURIComponent(`${companyName} CEO founder LinkedIn`);
    await page.goto(`https://www.google.com/search?q=${query}`);
    await wait(3000);

    const searchInfo = await stagehand.extract(
      `From Google results about "${companyName}":
      
      Extract:
      - CEO/Founder: first name, last name
      - CEO LinkedIn: https://linkedin.com/in/username
      - Company LinkedIn: https://linkedin.com/company/name
      - Company Twitter: https://twitter.com/handle or https://x.com/handle
      
      Sources to trust:
      - LinkedIn snippets
      - Crunchbase
      - Company website
      - News articles
      
      Extract current CEO only (not former).`,
      z.object({
        ceoFirstName: z.string().optional(),
        ceoLastName: z.string().optional(),
        ceoLinkedIn: z.string().optional(),
        companyLinkedIn: z.string().optional(),
        companyTwitter: z.string().optional(),
      })
    );

    Object.assign(result, searchInfo);

    // Log what we found
    const found = [];
    if (searchInfo.ceoFirstName && searchInfo.ceoLastName) {
      found.push(`${searchInfo.ceoFirstName} ${searchInfo.ceoLastName}`);
    }
    if (searchInfo.ceoLinkedIn) found.push('CEO LI');
    if (searchInfo.companyLinkedIn) found.push('Co LI');
    if (searchInfo.companyTwitter) found.push('Twitter');

    if (found.length > 0) {
      io.to(socketId).emit("log", { 
        type: "success", 
        message: `  ✅ Google: ${found.join(', ')}` 
      });
    } else {
      io.to(socketId).emit("log", { 
        type: "warning", 
        message: `  ⚠️  Nothing found on Google` 
      });
    }

    return result;

  } catch (error: any) {
    io.to(socketId).emit("log", { 
      type: "error", 
      message: `  ❌ Google error: ${error.message.substring(0, 30)}` 
    });
    return result;
  }
}

async function enrichCompanyData(
  stagehand: any, 
  company: any,
  socketId: string
): Promise<CompanyData> {
  io.to(socketId).emit("log", { 
    type: "info", 
    message: `\n🏢 ${company.name}` 
  });

  // Step 1: Extract from company website
  let info = await extractFromWebsite(stagehand, company.name, company.website, socketId);

  // Step 2: If missing info, try Google
  const needsGoogle = !info.ceoFirstName || !info.ceoLastName || !info.companyLinkedIn;
  
  if (needsGoogle) {
    const googleInfo = await searchGoogleForCEO(stagehand, company.name, socketId);
    
    // Merge results (prioritize website data)
    if (googleInfo.ceoFirstName && !info.ceoFirstName) info.ceoFirstName = googleInfo.ceoFirstName;
    if (googleInfo.ceoLastName && !info.ceoLastName) info.ceoLastName = googleInfo.ceoLastName;
    if (googleInfo.ceoLinkedIn && !info.ceoLinkedIn) info.ceoLinkedIn = googleInfo.ceoLinkedIn;
    if (googleInfo.companyLinkedIn && !info.companyLinkedIn) info.companyLinkedIn = googleInfo.companyLinkedIn;
    if (googleInfo.companyTwitter && !info.companyTwitter) info.companyTwitter = googleInfo.companyTwitter;
  }

  // Build final result
  const result: CompanyData = {
    companyName: company.name,
    website: company.website,
    ceoFirstName: info.ceoFirstName || "",
    ceoLastName: info.ceoLastName || "",
    ceoLinkedIn: info.ceoLinkedIn || "",
    ceoLinkedInHandle: extractLinkedInHandle(info.ceoLinkedIn || ""),
    ceoTwitter: info.ceoTwitter || "",
    ceoTwitterHandle: extractTwitterHandle(info.ceoTwitter || ""),
    companyLinkedIn: info.companyLinkedIn || "",
    companyLinkedInHandle: extractLinkedInHandle(info.companyLinkedIn || ""),
    companyTwitter: info.companyTwitter || "",
    companyTwitterHandle: extractTwitterHandle(info.companyTwitter || ""),
    g2Rating: company.rating || "",
    g2Reviews: company.reviews || "",
  };

  // Summary log
  const summary = [];
  if (result.ceoFirstName && result.ceoLastName) summary.push('CEO Name');
  if (result.ceoLinkedInHandle) summary.push(`LI:${result.ceoLinkedInHandle}`);
  if (result.ceoTwitterHandle) summary.push(result.ceoTwitterHandle);
  if (result.companyLinkedInHandle) summary.push(`Co:${result.companyLinkedInHandle}`);

  if (summary.length > 0) {
    io.to(socketId).emit("log", { 
      type: "success", 
      message: `  📋 ${summary.join(' | ')}` 
    });
  }

  io.to(socketId).emit("log", { type: "success", message: `  ✅ Done\n` });

  return result;
}

function saveToCSV(companies: CompanyData[], filename: string): void {
  const headers = [
    "Company Name",
    "Website",
    "CEO First Name",
    "CEO Last Name",
    "CEO LinkedIn URL",
    "CEO LinkedIn Handle",
    "CEO Twitter URL",
    "CEO Twitter Handle",
    "Company LinkedIn URL",
    "Company LinkedIn Handle",
    "Company Twitter URL",
    "Company Twitter Handle",
    "G2 Rating",
    "G2 Reviews",
  ];

  const rows = companies.map((c) => [
    `"${c.companyName}"`,
    c.website,
    c.ceoFirstName,
    c.ceoLastName,
    c.ceoLinkedIn,
    c.ceoLinkedInHandle,
    c.ceoTwitter,
    c.ceoTwitterHandle,
    c.companyLinkedIn,
    c.companyLinkedInHandle,
    c.companyTwitter,
    c.companyTwitterHandle,
    c.g2Rating,
    c.g2Reviews,
  ]);

  const csv = [headers.join(","), ...rows.map((row) => row.join(","))].join("\n");
  fs.writeFileSync(filename, csv);
}

// WebSocket events
io.on("connection", (socket) => {
  console.log(`✅ Client connected: ${socket.id}`);

  socket.on("start-scraping", async (data) => {
    if (isScrapingActive) {
      socket.emit("log", { 
        type: "error", 
        message: "⚠️  Scraping already in progress!" 
      });
      return;
    }

    isScrapingActive = true;
    const { url, maxCompanies } = data;
    const results: CompanyData[] = [];
    const timestamp = new Date().toISOString().split('T')[0];
    const filename = `g2_companies_${timestamp}.csv`;

    // Create session tracking
    const session = { stagehand: null as any, shouldStop: false };
    activeScrapingSessions.set(socket.id, session);

    socket.emit("scraping-started");
    socket.emit("log", { type: "success", message: "🎯 Welcome to Pocket Fund's G2 Scraper" });
    socket.emit("log", { type: "success", message: "🚀 Starting scraping process...\n" });

    let stagehand: any;

    try {
      // Check if stopped before starting
      if (session.shouldStop) {
        socket.emit("log", { type: "warning", message: "⏹️  Scraping stopped before starting" });
        socket.emit("scraping-stopped", { results, filename });
        return;
      }

      // Check for API key
      if (!process.env.OPENAI_API_KEY) {
        socket.emit("log", { 
          type: "error", 
          message: "❌ OPENAI_API_KEY is missing from environment variables. Please check your .env file." 
        });
        socket.emit("scraping-error", { error: "OPENAI_API_KEY is missing" });
        return;
      }

      // Initialize Stagehand
      // Use BROWSERBASE for production, LOCAL for development
      const stagehandEnv = process.env.STAGEHAND_ENV === "BROWSERBASE" ? "BROWSERBASE" : "LOCAL";
      
      stagehand = new Stagehand({
        env: stagehandEnv,
        model: "openai/gpt-4o-mini",
        apiKey: process.env.OPENAI_API_KEY,
        ...(stagehandEnv === "BROWSERBASE" && process.env.BROWSERBASE_API_KEY ? {
          browserbaseApiKey: process.env.BROWSERBASE_API_KEY,
          projectId: process.env.BROWSERBASE_PROJECT_ID,
        } : {}),
      });
      session.stagehand = stagehand;

      await stagehand.init();
      socket.emit("log", { type: "success", message: "✅ Browser initialized\n" });

      // Check if stopped after initialization
      if (session.shouldStop) {
        socket.emit("log", { type: "warning", message: "⏹️  Scraping stopped" });
        socket.emit("scraping-stopped", { results, filename });
        return;
      }

      // Scrape G2
      const companies = await scrapeG2ProductCards(stagehand, url, maxCompanies, socket.id);

      if (companies.length === 0) {
        socket.emit("log", { type: "error", message: "❌ No companies found" });
        socket.emit("scraping-complete", { results: [], filename });
        isScrapingActive = false;
        activeScrapingSessions.delete(socket.id);
        await stagehand.close();
        return;
      }

      // Process each company
      const totalToProcess = Math.min(companies.length, maxCompanies);
      socket.emit("log", { 
        type: "info", 
        message: `\n📊 Processing ${totalToProcess} companies...\n` 
      });

      for (let i = 0; i < totalToProcess; i++) {
        // Check if stopped
        if (session.shouldStop) {
          socket.emit("log", { 
            type: "warning", 
            message: `\n⏹️  Scraping stopped. Processed ${results.length}/${totalToProcess} companies` 
          });
          socket.emit("scraping-stopped", { results, filename });
          break;
        }

        const company = companies[i];
        const progress = Math.floor(((i + 1) / totalToProcess) * 100);
        
        socket.emit("progress", { 
          current: i + 1, 
          total: totalToProcess, 
          progress 
        });

        const enrichedData = await enrichCompanyData(stagehand, company, socket.id);
        
        results.push(enrichedData);
        socket.emit("company-added", enrichedData);
        
        // Save after each company
        saveToCSV(results, path.join("public", filename));

        // Rate limiting
        await wait(2000);
      }

      if (!session.shouldStop) {
        socket.emit("log", { 
          type: "success", 
          message: `\n🎉 Complete! Scraped ${results.length}/${totalToProcess} companies` 
        });
        socket.emit("scraping-complete", { results, filename });
      }

    } catch (error: any) {
      console.error("Scraping error:", error);
      socket.emit("log", { 
        type: "error", 
        message: `❌ Fatal error: ${error.message}` 
      });
      socket.emit("scraping-error", { error: error.message });
    } finally {
      if (stagehand) {
        await stagehand.close();
      }
      isScrapingActive = false;
      activeScrapingSessions.delete(socket.id);
    }
  });

  socket.on("stop-scraping", () => {
    const session = activeScrapingSessions.get(socket.id);
    if (session) {
      session.shouldStop = true;
      socket.emit("log", { type: "warning", message: "⏹️  Stop request received..." });
    } else {
      socket.emit("log", { type: "info", message: "ℹ️  No active scraping session to stop" });
    }
  });

  socket.on("disconnect", () => {
    console.log(`❌ Client disconnected: ${socket.id}`);
    // Clean up session on disconnect
    const session = activeScrapingSessions.get(socket.id);
    if (session && session.stagehand) {
      session.stagehand.close().catch(console.error);
    }
    activeScrapingSessions.delete(socket.id);
  });
});

// Start server
const PORT = process.env.PORT || 3000;

// Ensure public directory exists
if (!fs.existsSync("public")) {
  fs.mkdirSync("public", { recursive: true });
}
httpServer.listen(PORT, () => {
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║                                                           ║
║            🎯 Welcome to Pocket Fund's G2 Scraper         ║
║                                                           ║
║              🚀 Server running on port ${PORT}              ║
║              http://localhost:${PORT}                        ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
  `);
}).on('error', (err: any) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`
╔═══════════════════════════════════════════════════════════╗
║                                                           ║
║              ❌ Port ${PORT} is already in use!              ║
║                                                           ║
║  To fix this, either:                                     ║
║  1. Kill the process: lsof -ti:${PORT} | xargs kill -9      ║
║  2. Use a different port: PORT=3001 npm run dev          ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
    `);
  } else {
    console.error('❌ Server error:', err);
  }
  process.exit(1);
});