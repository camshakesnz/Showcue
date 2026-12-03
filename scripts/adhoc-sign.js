// electron-builder afterSign hook: give the Mac app an ad-hoc signature when no
// Developer ID certificate is available, so it runs on Apple Silicon Macs.
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  try {
    execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'ignore' });
    return; // already properly signed
  } catch (e) { /* not signed or seal broken: ad-hoc sign it */ }
  console.log(`  • ad-hoc signing ${app}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
