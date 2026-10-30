'use strict';

// Set port to 3000 by default (or process.env.PORT)
const PORT = process.env.PORT || 3000;
process.env.PORT = String(PORT);

// Entrypoint for backend server
require('./src/index.js');

