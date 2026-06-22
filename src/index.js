import express from 'express';
import config from './config.js';
import authRoutes from './routes/auth.js';
import workoutRoutes from './routes/workouts.js';

const app = express();

app.use(express.json({ limit: '10mb' }));

app.use('/api/auth', authRoutes);
app.use('/api/workouts', workoutRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.listen(config.port, () => {
  console.log(`Server running on port ${config.port}`);
});
