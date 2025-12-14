import "dotenv/config";
import express from "express";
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
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
let isScrapingActive = false;
app.get("/", (req, res) => {
    res.render("index");
});
// Helper function to extract LinkedIn handle from URL
function extractLinkedInHandle(url) {
    if (!url)
        return "";
    // Extract handle from URLs like:
    // https://www.linkedin.com/in/amitbentovim/ -> amitbentovim
    // https://www.linkedin.com/company/gong-io/ -> gong-io
    const match = url.match(/linkedin\.com\/(in|company)\/([^\/\?]+)/);
    return match ? match[2] : "";
}
// Helper function to extract Twitter handle from URL
function extractTwitterHandle(url) {
    if (!url)
        return "";
    // Extract handle from URLs like:
    // https://twitter.com/amitbentovim -> amitbentovim
    // https://x.com/gong_io -> gong_io
    const match = url.match(/(?:twitter|x)\.com\/([^\/\?]+)/);
    return match ? '@' + match[1] : "";
}
async function scrapeG2ProductCards(stagehand, url, maxProducts, socketId) {
    io.to(socketId).emit("log", { type: "info", message: `📊 Scraping G2 page: ${url}` });
    const page = stagehand.context.pages()[0];
    await page.goto(url);
    await wait(5000);
    io.to(socketId).emit("log", { type: "info", message: "Loading products..." });
    for (let i = 0; i < 5; i++) {
        await page.evaluate(() => window.scrollBy(0, 1500));
        await wait(1500);
    }
    io.to(socketId).emit("log", { type: "info", message: "Extracting company data from G2..." });
    const data = await stagehand.extract(`Extract ALL software products listed on this page (up to ${maxProducts} products). For each product, extract:
    - Company/Product name
    - The company's actual website URL (like https://gong.io, NOT g2.com links)
    - Star rating
    - Number of reviews`, z.object({
        companies: z.array(z.object({
            name: z.string(),
            website: z.string(),
            rating: z.string().optional(),
            reviews: z.string().optional(),
        }))
    }));
    const validCompanies = data.companies.filter((c) => c.website &&
        c.website.startsWith('http') &&
        !c.website.includes('g2.com') &&
        !c.website.match(/^\d+-\d+$/));
    io.to(socketId).emit("log", { type: "success", message: `✅ Found ${validCompanies.length} companies` });
    return validCompanies;
}
async function getCompanyInfo(stagehand, companyName, websiteUrl, socketId) {
    io.to(socketId).emit("log", { type: "info", message: `  🔍 Visiting ${websiteUrl}...` });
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
        // Extract whatever information is available
        const info = await stagehand.extract(`Extract ANY available information about ${companyName} from this page:
      - CEO or Founder: first name, last name, LinkedIn URL, Twitter/X URL
      - Company social media: LinkedIn company page URL, Twitter/X company URL
      
      Look for:
      - CEO/Founder section
      - Social media icons in header/footer
      - Team/About pages
      - Contact information
      
      Extract full URLs (e.g., https://linkedin.com/in/username or https://twitter.com/username)`, z.object({
            ceoFirstName: z.string().optional(),
            ceoLastName: z.string().optional(),
            ceoLinkedIn: z.string().optional(),
            ceoTwitter: z.string().optional(),
            companyLinkedIn: z.string().optional(),
            companyTwitter: z.string().optional(),
        }));
        // Update result with whatever we found
        Object.assign(result, info);
        if (info.ceoFirstName && info.ceoLastName) {
            io.to(socketId).emit("log", { type: "success", message: `  ✅ Found CEO: ${info.ceoFirstName} ${info.ceoLastName}` });
        }
        // Try About/Team page for more info
        if (!info.ceoFirstName || !info.companyLinkedIn) {
            io.to(socketId).emit("log", { type: "info", message: `  🔍 Checking About/Team page...` });
            const aboutLinks = await stagehand.observe("Find navigation links for About, Team, Leadership, Company, Contact pages");
            if (aboutLinks && aboutLinks.length > 0) {
                try {
                    await stagehand.act(`Click on ${aboutLinks[0]}`);
                    await wait(3000);
                    const moreInfo = await stagehand.extract(`Extract ANY available information about ${companyName}:
            - CEO/Founder details if visible
            - Social media links (LinkedIn, Twitter/X)
            
            Look for full URLs like https://linkedin.com/in/username or https://twitter.com/username`, z.object({
                        ceoFirstName: z.string().optional(),
                        ceoLastName: z.string().optional(),
                        ceoLinkedIn: z.string().optional(),
                        ceoTwitter: z.string().optional(),
                        companyLinkedIn: z.string().optional(),
                        companyTwitter: z.string().optional(),
                    }));
                    // Merge new info with existing (don't overwrite existing data)
                    if (moreInfo.ceoFirstName && !result.ceoFirstName)
                        result.ceoFirstName = moreInfo.ceoFirstName;
                    if (moreInfo.ceoLastName && !result.ceoLastName)
                        result.ceoLastName = moreInfo.ceoLastName;
                    if (moreInfo.ceoLinkedIn && !result.ceoLinkedIn)
                        result.ceoLinkedIn = moreInfo.ceoLinkedIn;
                    if (moreInfo.ceoTwitter && !result.ceoTwitter)
                        result.ceoTwitter = moreInfo.ceoTwitter;
                    if (moreInfo.companyLinkedIn && !result.companyLinkedIn)
                        result.companyLinkedIn = moreInfo.companyLinkedIn;
                    if (moreInfo.companyTwitter && !result.companyTwitter)
                        result.companyTwitter = moreInfo.companyTwitter;
                    if (moreInfo.ceoFirstName && moreInfo.ceoLastName) {
                        io.to(socketId).emit("log", { type: "success", message: `  ✅ Found CEO: ${moreInfo.ceoFirstName} ${moreInfo.ceoLastName}` });
                    }
                }
                catch (err) {
                    // Ignore errors
                }
            }
        }
        // Summary of what we found
        const found = [];
        if (result.ceoFirstName && result.ceoLastName)
            found.push("CEO");
        if (result.ceoLinkedIn)
            found.push("CEO LinkedIn");
        if (result.companyLinkedIn)
            found.push("Company LinkedIn");
        if (result.ceoTwitter || result.companyTwitter)
            found.push("Twitter");
        if (found.length > 0) {
            io.to(socketId).emit("log", { type: "success", message: `  ✅ Found: ${found.join(", ")}` });
        }
        return result;
    }
    catch (error) {
        io.to(socketId).emit("log", { type: "error", message: `  ❌ Error: ${error.message.substring(0, 60)}` });
        return result;
    }
}
async function tryGoogleSearch(stagehand, companyName, socketId) {
    io.to(socketId).emit("log", { type: "info", message: `  🔍 Searching Google for additional info...` });
    const result = {
        ceoFirstName: "",
        ceoLastName: "",
        ceoLinkedIn: "",
        companyLinkedIn: "",
        companyTwitter: "",
    };
    try {
        const page = stagehand.context.pages()[0];
        await page.goto("https://www.google.com");
        await wait(2000);
        await stagehand.act(`Search for "${companyName} CEO founder LinkedIn Twitter"`);
        await wait(3000);
        const searchInfo = await stagehand.extract(`Find information about ${companyName} from search results:
      - CEO or Founder name
      - LinkedIn URLs (personal or company) - extract full URLs
      - Twitter/X URLs (personal or company) - extract full URLs
      
      Use reliable sources like LinkedIn, Crunchbase, company website.`, z.object({
            ceoFirstName: z.string().optional(),
            ceoLastName: z.string().optional(),
            ceoLinkedIn: z.string().optional(),
            companyLinkedIn: z.string().optional(),
            companyTwitter: z.string().optional(),
        }));
        Object.assign(result, searchInfo);
        if (searchInfo.ceoFirstName && searchInfo.ceoLastName) {
            io.to(socketId).emit("log", { type: "success", message: `  ✅ Google found: ${searchInfo.ceoFirstName} ${searchInfo.ceoLastName}` });
        }
        return result;
    }
    catch (error) {
        return result;
    }
}
async function enrichCompanyData(stagehand, company, socketId) {
    io.to(socketId).emit("log", { type: "info", message: `\n🏢 Processing: ${company.name}` });
    // Get info from website
    let info = await getCompanyInfo(stagehand, company.name, company.website, socketId);
    // If we're missing CEO info, try Google
    if (!info.ceoFirstName || !info.ceoLastName || !info.companyLinkedIn) {
        const googleInfo = await tryGoogleSearch(stagehand, company.name, socketId);
        // Merge Google results (don't overwrite existing data)
        if (googleInfo.ceoFirstName && !info.ceoFirstName)
            info.ceoFirstName = googleInfo.ceoFirstName;
        if (googleInfo.ceoLastName && !info.ceoLastName)
            info.ceoLastName = googleInfo.ceoLastName;
        if (googleInfo.ceoLinkedIn && !info.ceoLinkedIn)
            info.ceoLinkedIn = googleInfo.ceoLinkedIn;
        if (googleInfo.companyLinkedIn && !info.companyLinkedIn)
            info.companyLinkedIn = googleInfo.companyLinkedIn;
        if (googleInfo.companyTwitter && !info.companyTwitter)
            info.companyTwitter = googleInfo.companyTwitter;
    }
    const result = {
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
    // Log extracted handles
    const handles = [];
    if (result.ceoLinkedInHandle)
        handles.push(`CEO LI: ${result.ceoLinkedInHandle}`);
    if (result.ceoTwitterHandle)
        handles.push(`CEO X: ${result.ceoTwitterHandle}`);
    if (result.companyLinkedInHandle)
        handles.push(`Company LI: ${result.companyLinkedInHandle}`);
    if (result.companyTwitterHandle)
        handles.push(`Company X: ${result.companyTwitterHandle}`);
    if (handles.length > 0) {
        io.to(socketId).emit("log", { type: "success", message: `  📱 Handles: ${handles.join(", ")}` });
    }
    io.to(socketId).emit("log", { type: "success", message: `  ✅ Complete` });
    return result;
}
function saveToCSV(companies, filename) {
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
io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);
    socket.on("start-scraping", async (data) => {
        if (isScrapingActive) {
            socket.emit("log", { type: "error", message: "Scraping is already in progress!" });
            return;
        }
        isScrapingActive = true;
        const { url, maxCompanies } = data;
        const results = [];
        const timestamp = new Date().toISOString().split('T')[0];
        const filename = `g2_companies_${timestamp}.csv`;
        socket.emit("scraping-started");
        socket.emit("log", { type: "success", message: "🚀 Starting G2 Scraper..." });
        let stagehand;
        try {
            stagehand = new Stagehand({
                env: "LOCAL",
                model: "openai/gpt-4o-mini",
            });
            await stagehand.init();
            socket.emit("log", { type: "success", message: "✅ Browser started" });
            const companies = await scrapeG2ProductCards(stagehand, url, maxCompanies, socket.id);
            if (companies.length === 0) {
                socket.emit("log", { type: "error", message: "❌ No companies found" });
                socket.emit("scraping-complete", { results: [], filename });
                isScrapingActive = false;
                await stagehand.close();
                return;
            }
            const totalToProcess = Math.min(companies.length, maxCompanies);
            for (let i = 0; i < totalToProcess; i++) {
                const company = companies[i];
                const progress = Math.floor(((i + 1) / totalToProcess) * 100);
                socket.emit("progress", { current: i + 1, total: totalToProcess, progress });
                const enrichedData = await enrichCompanyData(stagehand, company, socket.id);
                results.push(enrichedData);
                socket.emit("company-added", enrichedData);
                saveToCSV(results, path.join("public", filename));
                await wait(2000);
            }
            socket.emit("log", { type: "success", message: `\n🎉 Scraping complete! Processed ${results.length} companies` });
            socket.emit("scraping-complete", { results, filename });
        }
        catch (error) {
            socket.emit("log", { type: "error", message: `❌ Error: ${error.message}` });
            socket.emit("scraping-error", { error: error.message });
        }
        finally {
            if (stagehand) {
                await stagehand.close();
            }
            isScrapingActive = false;
        }
    });
    socket.on("disconnect", () => {
        console.log("Client disconnected:", socket.id);
    });
});
const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
    console.log(`\n🚀 Server running at http://localhost:${PORT}`);
    console.log(`Open your browser and visit the URL above\n`);
});
