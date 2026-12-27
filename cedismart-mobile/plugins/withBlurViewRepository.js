const { withProjectBuildGradle } = require('expo/config-plugins');

const marker = '// cedismart-blurview-repository';
const block = `
${marker}
// BlurView's official release artifacts live on JitPack. Do not query Maven
// Central for these exact coordinates or let an unrelated repository supply them.
allprojects {
  repositories {
    exclusiveContent {
      forRepository {
        maven {
          name = "CediSmartBlurView"
          url = uri("https://jitpack.io")
        }
      }
      filter {
        includeModule("com.github.Dimezis", "BlurView")
      }
    }
  }
}
`;

function configureBlurViewRepository(contents) {
  if (contents.includes(marker)) return contents;
  return contents.trimEnd() + '\n' + block;
}

module.exports = function withBlurViewRepository(config) {
  return withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') throw new Error('Expected generated Groovy project build.gradle');
    mod.modResults.contents = configureBlurViewRepository(mod.modResults.contents);
    return mod;
  });
};
module.exports.configureBlurViewRepository = configureBlurViewRepository;
