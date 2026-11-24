'use strict';

/**
 * api/index.js — Vercel Serverless Function entry point
 * 
 * Routes incoming serverless HTTP invocations to the Express application.
 */
const app = require('../backend/server');

module.exports = app;

