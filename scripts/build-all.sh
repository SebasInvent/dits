#!/usr/bin/env bash
# Build all components of Dits by Invent

set -e

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "Building Dits by Invent from $ROOT_DIR"

cd "$ROOT_DIR"

# 1. Install root dependencies
echo "📦 Installing root dependencies..."
npm install

# 2. Build MCP Server
echo "🔨 Building MCP Server..."
cd "$ROOT_DIR/src/mcp-server"
npm install
npm run build

# 3. Verify CEP panels exist
echo "✅ Verifying CEP panels..."
if [ ! -d "$ROOT_DIR/src/cep-panels/after-effects" ]; then
  echo "❌ AE CEP panel not found"
  exit 1
fi

if [ ! -d "$ROOT_DIR/src/cep-panels/premiere-pro" ]; then
  echo "❌ PR CEP panel not found"
  exit 1
fi

if [ ! -d "$ROOT_DIR/src/uxp-panel/premiere-pro" ]; then
  echo "❌ UXP panel not found"
  exit 1
fi

echo ""
echo "✅ Build complete!"
echo ""
echo "📋 Next steps:"
echo "1. Install CEP panels:"
echo "   npm run install:ae"
echo "   npm run install:pr"
echo ""
echo "2. Enable CEP debug mode:"
echo "   macOS: defaults write com.adobe.CSXS.11 PlayerDebugMode 1"
echo "   Windows: reg add \"HKCU\\Software\\Adobe\\CSXS.11\" /v PlayerDebugMode /t REG_SZ /d \"1\" /f"
echo ""
echo "3. For Premiere UXP panel (transcripts):"
echo "   - Install Adobe UXP Developer Tools from Creative Cloud"
echo "   - Open UDT → Add Plugin → select $ROOT_DIR/src/uxp-panel/premiere-pro/manifest.json"
echo "   - Click Load & Watch"
echo ""
echo "4. Configure opencode (see config/opencode.jsonc)"
echo ""
echo "5. Start Adobe apps, open Window > Extensions > Dits MCP Bridge"