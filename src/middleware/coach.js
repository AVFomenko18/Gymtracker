function requireCoach(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (req.dbUser.role !== 'coach') {
    return res.status(403).json({ error: 'Раздел доступен только тренеру' });
  }
  next();
}

module.exports = requireCoach;
