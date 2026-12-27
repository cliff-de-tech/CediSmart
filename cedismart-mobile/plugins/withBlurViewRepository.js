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


const providerMarker = '// cedismart-bouncy-castle-version';
const providerBlock = `
${providerMarker}
// expo-updates 58 selects bcutil 1.81, whose provider constraint is [1.81,1.82).
// Keep this exact compatible release deterministic; do not rewrite other versions.
allprojects {
  configurations.configureEach {
    resolutionStrategy.eachDependency { details ->
      if (details.requested.group == "org.bouncycastle" &&
          details.requested.name == "bcprov-jdk15to18" &&
          details.requested.version == "[1.81,1.82)") {
        details.useVersion("1.81")
        details.because("Align provider with Expo Updates bcutil 1.81")
      }
    }
  }
}
`;

function configureNativeDependencies(contents) {
  const repositories = configureBlurViewRepository(contents);
  if (repositories.includes(providerMarker)) return repositories;
  return repositories.trimEnd() + '\n' + providerBlock;
}

module.exports = function withBlurViewRepository(config) {
  return withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') throw new Error('Expected generated Groovy project build.gradle');
    mod.modResults.contents = configureNativeDependencies(mod.modResults.contents);
    return mod;
  });
};
module.exports.configureBlurViewRepository = configureBlurViewRepository;
module.exports.configureNativeDependencies = configureNativeDependencies;
