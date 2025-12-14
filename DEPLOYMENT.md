# 🚀 Deployment Guide - Pocket Fund G2 Scraper

Complete deployment guide for multiple platforms.

## 📋 Prerequisites

- Node.js 20+ installed locally
- Git repository set up
- OpenAI API key
- (Optional) Browserbase API key for cloud browser automation

## 🔑 Environment Variables

Required environment variables:

```bash
OPENAI_API_KEY=your_openai_api_key_here
PORT=3000  # Optional, defaults to 3000
NODE_ENV=production

# Optional: For cloud browser automation (recommended for production)
STAGEHAND_ENV=BROWSERBASE
BROWSERBASE_API_KEY=your_browserbase_key
BROWSERBASE_PROJECT_ID=your_project_id
```

## 🐳 Docker Deployment (Recommended)

### Build Docker Image

```bash
docker build -t pocket-fund-g2-scraper .
```

### Run Locally with Docker

```bash
docker run -p 3000:3000 \
  -e OPENAI_API_KEY=your_key_here \
  -e NODE_ENV=production \
  pocket-fund-g2-scraper
```

### Test Docker Build

```bash
# Build
docker build -t pocket-fund-g2-scraper .

# Run
docker run -p 3000:3000 \
  --env-file .env \
  pocket-fund-g2-scraper
```

## 🚂 Railway Deployment

Railway is great for Node.js apps with browser automation.

### Steps

1. **Install Railway CLI** (optional):
   ```bash
   npm i -g @railway/cli
   railway login
   ```

2. **Deploy via Railway Dashboard**:
   - Go to [railway.app](https://railway.app)
   - Click "New Project"
   - Select "Deploy from GitHub repo"
   - Connect your repository
   - Railway will auto-detect the Dockerfile

3. **Set Environment Variables**:
   - Go to your project → Variables
   - Add:
     - `OPENAI_API_KEY`
     - `NODE_ENV=production`
     - `PORT=3000` (auto-set by Railway)
     - (Optional) `STAGEHAND_ENV=BROWSERBASE`
     - (Optional) `BROWSERBASE_API_KEY` and `BROWSERBASE_PROJECT_ID`

4. **Deploy via CLI** (alternative):
   ```bash
   railway init
   railway up
   ```

5. **Get Your URL**:
   - Railway provides a URL like: `https://your-app.railway.app`

### Railway Pricing
- Free tier: $5 credit/month
- Hobby: $20/month
- Pro: $100/month

## 🎨 Render Deployment

Render is another excellent option with free tier.

### Steps

1. **Go to Render Dashboard**:
   - Visit [render.com](https://render.com)
   - Sign up/login

2. **Create New Web Service**:
   - Click "New +" → "Web Service"
   - Connect your GitHub repository

3. **Configure Service**:
   - **Name**: `pocket-fund-g2-scraper`
   - **Environment**: `Docker`
   - **Region**: Choose closest to you
   - **Branch**: `main` (or your default branch)
   - **Root Directory**: Leave empty
   - **Dockerfile Path**: `./Dockerfile`

4. **Set Environment Variables**:
   - `OPENAI_API_KEY`: Your OpenAI key
   - `NODE_ENV`: `production`
   - `PORT`: `3000` (auto-set by Render)
   - (Optional) `STAGEHAND_ENV`: `BROWSERBASE`
   - (Optional) `BROWSERBASE_API_KEY` and `BROWSERBASE_PROJECT_ID`

5. **Deploy**:
   - Click "Create Web Service"
   - Render will build and deploy automatically

### Render Pricing
- Free tier: 750 hours/month (sleeps after 15 min inactivity)
- Starter: $7/month (always on)

## ✈️ Fly.io Deployment

Fly.io offers global deployment with great performance.

### Steps

1. **Install Fly CLI**:
   ```bash
   curl -L https://fly.io/install.sh | sh
   ```

2. **Login**:
   ```bash
   fly auth login
   ```

3. **Launch App**:
   ```bash
   fly launch
   ```
   - Follow prompts
   - Don't deploy yet (we'll set secrets first)

4. **Set Secrets** (Environment Variables):
   ```bash
   fly secrets set OPENAI_API_KEY=your_key_here
   fly secrets set NODE_ENV=production
   fly secrets set STAGEHAND_ENV=BROWSERBASE  # Optional
   fly secrets set BROWSERBASE_API_KEY=your_key  # Optional
   fly secrets set BROWSERBASE_PROJECT_ID=your_id  # Optional
   ```

5. **Deploy**:
   ```bash
   fly deploy
   ```

6. **Open App**:
   ```bash
   fly open
   ```

### Fly.io Pricing
- Free tier: 3 shared-cpu-1x VMs, 3GB persistent storage
- Paid: $1.94/month per VM

## 🌐 Vercel Deployment

Vercel is great but requires some adjustments for long-running processes.

### Steps

1. **Install Vercel CLI**:
   ```bash
   npm i -g vercel
   ```

2. **Create `vercel.json`**:
   ```json
   {
     "version": 2,
     "builds": [
       {
         "src": "server.ts",
         "use": "@vercel/node"
       }
     ],
     "routes": [
       {
         "src": "/(.*)",
         "dest": "server.ts"
       }
     ]
   }
   ```

3. **Deploy**:
   ```bash
   vercel
   ```

4. **Set Environment Variables**:
   - Go to Vercel Dashboard → Your Project → Settings → Environment Variables
   - Add all required variables

**Note**: Vercel has function timeout limits. Consider Railway or Render for this app.

## 🔧 Local Production Build

Test production build locally:

```bash
# Build
npm run build

# Start production server
npm start
```

## 📝 Post-Deployment Checklist

- [ ] Environment variables set correctly
- [ ] App accessible via provided URL
- [ ] Health check endpoint working (`/`)
- [ ] Can start a scraping job
- [ ] Browser automation working (check logs)
- [ ] CSV files downloadable
- [ ] Socket.io connections working

## 🐛 Troubleshooting

### Port Already in Use
```bash
# Find process
lsof -ti:3000

# Kill process
kill -9 $(lsof -ti:3000)
```

### Browser Automation Issues
- For production, use `STAGEHAND_ENV=BROWSERBASE` with Browserbase API key
- Local browser automation may not work in all cloud environments
- Check platform documentation for browser/Chrome installation

### Build Failures
- Ensure all dependencies are in `package.json`
- Check Dockerfile for correct Node version
- Verify TypeScript compilation succeeds: `npm run build`

### Environment Variables Not Loading
- Verify `.env` file format (no spaces around `=`)
- Check platform-specific env var settings
- Restart service after adding new variables

## 🔒 Security Notes

- Never commit `.env` files
- Use platform secrets management for API keys
- Enable HTTPS in production
- Consider rate limiting for public deployments

## 📊 Monitoring

Recommended monitoring:
- **Uptime**: UptimeRobot, Pingdom
- **Logs**: Platform-native logging (Railway, Render, Fly.io all have built-in)
- **Errors**: Sentry (optional)

## 🎯 Recommended Platform

For this application, we recommend:
1. **Railway** - Best balance of features and ease of use
2. **Render** - Great free tier, easy setup
3. **Fly.io** - Best for global performance

All three support Docker and handle browser automation well.

---

**Need Help?** Check platform-specific documentation or open an issue.

