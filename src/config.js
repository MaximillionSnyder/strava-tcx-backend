import 'dotenv/config';

if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET environment variable is required');
}

export default {
  port: process.env.PORT || 3000,
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  strava: {
    clientId: process.env.STRAVA_CLIENT_ID,
    clientSecret: process.env.STRAVA_CLIENT_SECRET,
    redirectUri: process.env.STRAVA_REDIRECT_URI,
    tokenUrl: 'https://www.strava.com/oauth/token',
    uploadUrl: 'https://www.strava.com/api/v3/uploads',
    authUrl: 'https://www.strava.com/oauth/authorize'
  },
  database: process.env.DATABASE_PATH || './data/app.db',
  upload: {
    maxPer15Min: 100,
    retryDelayMs: 60000
  }
};
