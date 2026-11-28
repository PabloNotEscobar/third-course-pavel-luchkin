// Только запуск: рабочая база, порт, listen. Вся логика API в app.js.
const { initDatabase } = require('./db');
const { createApp } = require('./app');

const PORT = process.env.PORT || 3000;

const db = initDatabase();
createApp(db).listen(PORT, () => {
  console.log(`Server started on http://localhost:${PORT}`);
});
