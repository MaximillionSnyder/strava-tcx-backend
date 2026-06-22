import jwt from 'jsonwebtoken';
import config from '../config.js';

export function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  try {
    const decoded = jwt.verify(token, config.jwtSecret);
    req.athleteId = decoded.athleteId;
    next();
  } catch (err) {
    return res.status(403).json({ error: 'Invalid token' });
  }
}

export function generateToken(athleteId) {
  return jwt.sign({ athleteId }, config.jwtSecret, { expiresIn: '7d' });
}
