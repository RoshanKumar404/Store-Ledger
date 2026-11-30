const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

// 1. Find the project and workspace directories
const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// 2. Watch all files within the monorepo
config.watchFolders = [monorepoRoot];

// 3. Let Metro know where to resolve packages and in what order
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules/.pnpm/node_modules'),
];

// 4. Resolve hoisted expo-router/entry when Expo's virtual entry requests ./node_modules/expo-router/entry
const expoRouterEntry = require.resolve('expo-router/entry');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === './node_modules/expo-router/entry') {
    return {
      filePath: expoRouterEntry,
      type: 'sourceFile',
    };
  }
  return context.resolveRequest(context, moduleName, platform);
};

// Ensure serverRoot stays inside apps/mobile so relative paths (like index.js and ./app) resolve correctly
config.server = {
  ...config.server,
  unstable_serverRoot: projectRoot,
};

module.exports = config;
