import "dotenv/config";
import { Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";
import * as fs from "fs";
import * as readline from "readline";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

interface CompanyData {
  companyName: string;
  website: string;
  ceoFirstName: string;
  ceoLastName: string;
  ceoLinkedIn: string;
  ceoTwitter: string;
  g2Rating: string;
  g2Reviews: string;
}

// Create readline interface for user input
function askQuestion(query: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise(resolve => rl.question(query, (answer) => {
    rl.close();
    resolve(answer);
  }));
}

async function scrapeG2Page(stagehand: any, url: string): Promise<any[]> {
  console.log(`\n📊 Scraping companies from: ${url}\n`);
  const page = stagehand.context.pages()[0];

  await page.goto(url);
  await wait(5000);

  // Scroll to load all products on the page
  console.log("Loading all products...");
  for (let i = 0; i < 8; i++) {
    await page.evaluate(() => window.scrollBy(0, 1500));
    await wait(1500);
  }
  
  await page.evaluate(() => window.scrollTo(0, 0));
  await wait(2000);

  console.log("Extracting company data...");
  const data = await stagehand.extract(
    `Extract ALL software products visible on this G2 page. 
    For EACH product card you see, extract:
    - Company/Product name
    - The company's actual website URL (like https://gong.io, NOT g2.com links)
    - Star rating (e.g., "4.8 out of 5")
    - Number of reviews (e.g., "6,419")
    
    Extract ALL products - there should be 25-50 products on this page.
    The website URL must be the real company website, not a G2 page.`,
    z.object({
      companies: z.array(z.object({
        name: z.string(),
        website: z.string(),
        rating: z.string().optional(),
        reviews: z.string().optional(),
      }))
    })
  );

  const validCompanies = data.companies.filter((c: any) => 
    c.website && 
    c.website.startsWith('http') && 
    !c.website.includes('g2.com') &&
    !c.website.match(/^\d+-\d+$/)
  );

  console.log(`\n✅ Found ${validCompanies.length} companies with valid websites`);
  console.log(`\nCompanies found:`);
  validCompanies.forEach((c: any, i: number) => {
    console.log(`  ${i + 1}. ${c.name} - ${c.website}`);
  });
  console.log('\n');
  
  return validCompanies;
}

async function getCEOFromWebsite(stagehand: any, companyName: string, websiteUrl: string): Promise<any> {
  console.log(`  🔍 Visiting ${websiteUrl}...`);
  
  try {
    const page = stagehand.context.pages()[0];
    await page.goto(websiteUrl, { timeout: 20000 });
    await wait(3000);
    
    let ceoData = await stagehand.extract(
      `Find the CEO or founder information for ${companyName} on this page.
      Extract:
      - First name
      - Last name
      - LinkedIn URL (if visible)
      - Twitter/X URL (if visible)
      
      Only return the CEO or main founder. Ignore testimonials or customer quotes.`,
      z.object({
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        linkedIn: z.string().optional(),
        twitter: z.string().optional(),
      })
    );

    if (ceoData.firstName && ceoData.lastName) {
      console.log(`  ✅ Found on homepage: ${ceoData.firstName} ${ceoData.lastName}`);
      return ceoData;
    }

    console.log(`  🔍 Looking for About/Team page...`);
    
    const aboutLinks = await stagehand.observe(
      "Find navigation links for About, Team, Leadership, Company pages"
    );

    if (aboutLinks && aboutLinks.length > 0) {
      console.log(`  📄 Clicking About page...`);
      
      try {
        await stagehand.act(`Click on ${aboutLinks[0]}`);
        await wait(3000);

        ceoData = await stagehand.extract(
          `Find the CEO or founder of ${companyName}.
          Extract:
          - First name
          - Last name
          - LinkedIn URL (if visible)
          - Twitter/X URL (if visible)
          
          Look for titles: CEO, Founder, Co-founder, Chief Executive Officer.`,
          z.object({
            firstName: z.string().optional(),
            lastName: z.string().optional(),
            linkedIn: z.string().optional(),
            twitter: z.string().optional(),
          })
        );

        if (ceoData.firstName && ceoData.lastName) {
          console.log(`  ✅ Found on About page: ${ceoData.firstName} ${ceoData.lastName}`);
          return ceoData;
        }
      } catch (err) {
        console.log(`  ⚠️  Could not access About page`);
      }
    }

    console.log(`  ⚠️  CEO not found on website`);
    return null;

  } catch (error: any) {
    console.log(`  ❌ Error: ${error.message.substring(0, 60)}`);
    return null;
  }
}

async function getCEOFromGoogle(stagehand: any, companyName: string): Promise<any> {
  console.log(`  🔍 Searching Google...`);
  
  try {
    const page = stagehand.context.pages()[0];
    
    await page.goto("https://www.google.com");
    await wait(2000);
    
    await stagehand.act(`Search for "${companyName} CEO founder LinkedIn"`);
    await wait(3000);

    const ceoData = await stagehand.extract(
      `Find the CEO or founder of ${companyName} from search results.
      Extract:
      - First name
      - Last name
      - LinkedIn profile URL
      - Twitter/X profile URL (if visible)
      
      Use reliable sources like LinkedIn, Crunchbase, or news articles.`,
      z.object({
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        linkedIn: z.string().optional(),
        twitter: z.string().optional(),
      })
    );

    if (ceoData.firstName && ceoData.lastName) {
      console.log(`  ✅ Found via Google: ${ceoData.firstName} ${ceoData.lastName}`);
      return ceoData;
    }

    console.log(`  ⚠️  Not found via Google`);
    return null;

  } catch (error: any) {
    console.log(`  ❌ Google search failed: ${error.message.substring(0, 60)}`);
    return null;
  }
}

async function enrichCompanyData(
  stagehand: any, 
  company: any
): Promise<CompanyData | null> {
  console.log(`\n🏢 ${company.name}`);
  console.log(`  Website: ${company.website}`);

  let ceoInfo = await getCEOFromWebsite(stagehand, company.name, company.website);

  if (!ceoInfo || !ceoInfo.firstName) {
    ceoInfo = await getCEOFromGoogle(stagehand, company.name);
  }

  if (!ceoInfo || !ceoInfo.firstName) {
    console.log(`  ⚠️  Skipping - CEO not found\n`);
    return null;
  }

  const result: CompanyData = {
    companyName: company.name,
    website: company.website,
    ceoFirstName: ceoInfo.firstName || "",
    ceoLastName: ceoInfo.lastName || "",
    ceoLinkedIn: ceoInfo.linkedIn || "",
    ceoTwitter: ceoInfo.twitter || "",
    g2Rating: company.rating || "",
    g2Reviews: company.reviews || "",
  };

  console.log(`  ✅ Complete\n`);
  return result;
}

function saveToCSV(companies: CompanyData[], filename: string) {
  const headers = [
    "Company Name",
    "Website",
    "CEO First Name",
    "CEO Last Name",
    "CEO LinkedIn",
    "CEO Twitter",
    "G2 Rating",
    "G2 Reviews",
  ];

  const rows = companies.map((c) => [
    `"${c.companyName}"`,
    c.website,
    c.ceoFirstName,
    c.ceoLastName,
    c.ceoLinkedIn,
    c.ceoTwitter,
    c.g2Rating,
    c.g2Reviews,
  ]);

  const csv = [headers.join(","), ...rows.map((row) => row.join(","))].join("\n");
  fs.writeFileSync(filename, csv);
  
  console.log(`\n💾 Saved ${companies.length} companies to ${filename}`);
}

async function main() {
  console.clear();
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║                                                           ║
║            🎯 Welcome to Pocket Fund's G2 Scraper         ║
║           🚀 G2 Company Scraper with CEO Finder          ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
  `);

  // Get URL from user
  const url = await askQuestion("📎 Paste G2 category URL (e.g., https://www.g2.com/categories/...): ");
  
  if (!url.includes('g2.com')) {
    console.log("\n❌ Invalid URL. Please provide a G2.com URL.");
    process.exit(1);
  }

  console.log("\n🔧 Starting browser...\n");

  // Check for API key
  if (!process.env.OPENAI_API_KEY) {
    console.log("\n❌ ERROR: OPENAI_API_KEY is missing from environment variables.");
    console.log("Please make sure your .env file contains: OPENAI_API_KEY=your_key_here\n");
    process.exit(1);
  }

  // Use BROWSERBASE for production, LOCAL for development
  const stagehandEnv = process.env.STAGEHAND_ENV === "BROWSERBASE" ? "BROWSERBASE" : "LOCAL";
  
  const stagehand = new Stagehand({
    env: stagehandEnv,
    model: "openai/gpt-4o-mini",
    apiKey: process.env.OPENAI_API_KEY,
    ...(stagehandEnv === "BROWSERBASE" && process.env.BROWSERBASE_API_KEY ? {
      browserbaseApiKey: process.env.BROWSERBASE_API_KEY,
      projectId: process.env.BROWSERBASE_PROJECT_ID,
    } : {}),
  });

  await stagehand.init();

  const results: CompanyData[] = [];
  const timestamp = new Date().toISOString().split('T')[0];
  const filename = `g2_companies_${timestamp}.csv`;

  try {
    // Step 1: Scrape companies from G2
    const companies = await scrapeG2Page(stagehand, url);
    
    if (companies.length === 0) {
      console.log("\n❌ No companies found. Please check the URL and try again.");
      await stagehand.close();
      process.exit(0);
    }

    console.log(`\n${'='.repeat(60)}`);
    console.log(`📋 Total companies to process: ${companies.length}`);
    console.log(`${'='.repeat(60)}\n`);

    // Step 2: Enrich each company
    for (let i = 0; i < companies.length; i++) {
      const company = companies[i];
      const progress = Math.floor((i / companies.length) * 100);
      console.log(`\n[${'█'.repeat(Math.floor(progress / 5))}${'░'.repeat(20 - Math.floor(progress / 5))}] ${progress}% - ${i + 1}/${companies.length}`);
      
      const enrichedData = await enrichCompanyData(stagehand, company);
      
      if (enrichedData) {
        results.push(enrichedData);
        saveToCSV(results, filename);
      }

      await wait(2000);
    }

    console.log(`\n${'='.repeat(60)}`);
    console.log(`🎉 SCRAPING COMPLETE`);
    console.log(`📊 Successfully scraped: ${results.length}/${companies.length} companies`);
    console.log(`💾 File saved: ${filename}`);
    console.log(`${'='.repeat(60)}\n`);

  } catch (error: any) {
    console.error(`\n❌ Error: ${error.message}`);
    console.error(error.stack);
  } finally {
    await stagehand.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});