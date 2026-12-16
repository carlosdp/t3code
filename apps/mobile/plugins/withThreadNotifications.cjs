"use strict";

const { IOSConfig, withXcodeProject } = require("expo/config-plugins");

const targetName = "ThreadNotifications";
const source = `../plugins/${targetName}/NotificationService.swift`;
const portraits = Array.from({ length: 24 }, (_, index) => `../assets/space/lead-${index}.png`);

module.exports = function withThreadNotifications(config) {
  const bundleIdentifier = `${config.ios.bundleIdentifier}.notifications`;
  config.ios.entitlements["com.apple.developer.usernotifications.communication"] = true;
  const activities = (config.ios.infoPlist.NSUserActivityTypes ??= []);
  if (!activities.includes("INSendMessageIntent")) activities.push("INSendMessageIntent");

  // EAS resolves signing credentials before prebuild creates the native target.
  const build = (config.extra.eas.build ??= {});
  const experimental = (build.experimental ??= {});
  const ios = (experimental.ios ??= {});
  const extensions = (ios.appExtensions ??= []);
  extensions.push({ targetName, bundleIdentifier, entitlements: {} });

  return withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    let target = IOSConfig.Target.getNativeTargets(project).find(
      ([, entry]) => IOSConfig.XcodeUtils.unquote(entry.name) === targetName,
    )?.[1];
    if (!target) {
      // node-xcode only wires the app's target dependency when both sections already exist.
      project.hash.project.objects.PBXTargetDependency ??= {};
      project.hash.project.objects.PBXContainerItemProxy ??= {};
      const extension = project.addTarget(targetName, "app_extension");
      target = extension.pbxNativeTarget;
      project.addBuildPhase([source], "PBXSourcesBuildPhase", "Sources", extension.uuid);
      project.addBuildPhase(portraits, "PBXResourcesBuildPhase", "Resources", extension.uuid);
      const group = project.addPbxGroup([source, ...portraits], targetName, '""');
      project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
    }

    const configurations = IOSConfig.XcodeUtils.getBuildConfigurationsForListId(
      project,
      target.buildConfigurationList,
    );
    for (const [, configuration] of configurations) {
      Object.assign(configuration.buildSettings, {
        APPLICATION_EXTENSION_API_ONLY: "YES",
        CODE_SIGN_STYLE: "Automatic",
        CURRENT_PROJECT_VERSION: cfg.ios.buildNumber ?? "1",
        DEVELOPMENT_TEAM: cfg.ios.appleTeamId,
        INFOPLIST_FILE: `"../plugins/${targetName}/Info.plist"`,
        IPHONEOS_DEPLOYMENT_TARGET: "18.0",
        MARKETING_VERSION: cfg.version,
        PRODUCT_BUNDLE_IDENTIFIER: bundleIdentifier,
        SWIFT_VERSION: "5.0",
        TARGETED_DEVICE_FAMILY: '"1,2"',
        WADE_DISPLAY_NAME: `"${cfg.name}"`,
      });
    }
    return cfg;
  });
};
