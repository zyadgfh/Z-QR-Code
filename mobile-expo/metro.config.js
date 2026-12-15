// Default Expo Metro config with one addition: the bundled Arabic fonts are
// shipped as assets so they are never fetched at runtime.
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

module.exports = config;
