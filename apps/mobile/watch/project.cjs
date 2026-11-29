const fs = require("node:fs");
const path = require("node:path");
const sourceFiles = () =>
  fs
    .readdirSync(path.join(__dirname, "Sources"))
    .filter((x) => x.endsWith(".swift"))
    .sort();
function settings({ bundleId, version, buildNumber, teamId }) {
  return {
    SDKROOT: "watchos",
    SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
    WATCHOS_DEPLOYMENT_TARGET: "10.0",
    TARGETED_DEVICE_FAMILY: "4",
    SWIFT_VERSION: "5.0",
    SWIFT_STRICT_CONCURRENCY: "targeted",
    PRODUCT_NAME: "T3Watch",
    PRODUCT_BUNDLE_IDENTIFIER: bundleId + ".watchkitapp",
    GENERATE_INFOPLIST_FILE: "YES",
    INFOPLIST_FILE: '"T3Watch/Info.plist"',
    INFOPLIST_KEY_CFBundleDisplayName: '"T3 Code Personal"',
    INFOPLIST_KEY_WKApplication: "YES",
    INFOPLIST_KEY_WKRunsIndependentlyOfCompanionApp: "YES",
    INFOPLIST_KEY_WKCompanionAppBundleIdentifier: bundleId,
    INFOPLIST_KEY_NSMicrophoneUsageDescription:
      '"Record a message for transcription on your T3 environment. Nothing is sent until you review the draft."',
    MARKETING_VERSION: version,
    CURRENT_PROJECT_VERSION: buildNumber,
    APS_ENVIRONMENT: "development",
    CODE_SIGN_STYLE: "Automatic",
    ...(teamId ? { DEVELOPMENT_TEAM: teamId } : {}),
    CODE_SIGN_ENTITLEMENTS: '"$(SRCROOT)/T3Watch/Watch.entitlements"',
    // The complication reads the Watch credential from this shared keychain group.
    T3_KEYCHAIN_GROUP: bundleId + ".watchkitapp.shared",
    LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks"',
    ASSETCATALOG_COMPILER_APPICON_NAME: "AppIcon",
    SKIP_INSTALL: "YES",
  };
}
function widgetSettings({ bundleId, version, buildNumber, teamId }) {
  return {
    SDKROOT: "watchos",
    SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
    WATCHOS_DEPLOYMENT_TARGET: "10.0",
    TARGETED_DEVICE_FAMILY: "4",
    SWIFT_VERSION: "5.0",
    PRODUCT_NAME: "T3WatchWidgets",
    PRODUCT_BUNDLE_IDENTIFIER: bundleId + ".watchkitapp.widgets",
    GENERATE_INFOPLIST_FILE: "YES",
    INFOPLIST_FILE: '"T3WatchWidgets/Info.plist"',
    INFOPLIST_KEY_CFBundleDisplayName: '"T3 Code Personal"',
    MARKETING_VERSION: version,
    CURRENT_PROJECT_VERSION: buildNumber,
    APPLICATION_EXTENSION_API_ONLY: "YES",
    // Complication reload pushes (watchOS 26) need the push entitlement on the extension.
    APS_ENVIRONMENT: "development",
    CODE_SIGN_STYLE: "Automatic",
    CODE_SIGN_ENTITLEMENTS: '"$(SRCROOT)/T3WatchWidgets/Widgets.entitlements"',
    T3_KEYCHAIN_GROUP: bundleId + ".watchkitapp.shared",
    ...(teamId ? { DEVELOPMENT_TEAM: teamId } : {}),
    LD_RUNPATH_SEARCH_PATHS:
      '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
    SKIP_INSTALL: "YES",
  };
}
const contents = (value) => JSON.stringify({ ...value, info: { author: "xcode", version: 1 } });
function copySources(destination) {
  const icon = path.join(destination, "Assets.xcassets", "AppIcon.appiconset");
  fs.mkdirSync(icon, { recursive: true });
  fs.writeFileSync(path.join(destination, "Assets.xcassets", "Contents.json"), contents({}));
  // App Store Connect rejects Watch icons with an alpha channel, so this copy is flattened.
  fs.copyFileSync(path.join(__dirname, "AppIcon.png"), path.join(icon, "AppIcon.png"));
  fs.writeFileSync(
    path.join(icon, "Contents.json"),
    contents({
      images: [
        { filename: "AppIcon.png", idiom: "universal", platform: "watchos", size: "1024x1024" },
      ],
    }),
  );
  for (const file of sourceFiles())
    fs.copyFileSync(path.join(__dirname, "Sources", file), path.join(destination, file));
  fs.copyFileSync(
    path.join(__dirname, "Watch.entitlements"),
    path.join(destination, "Watch.entitlements"),
  );
  fs.copyFileSync(path.join(__dirname, "Info.plist"), path.join(destination, "Info.plist"));
  const widgets = path.join(destination, "..", "T3WatchWidgets");
  fs.mkdirSync(widgets, { recursive: true });
  for (const file of fs.readdirSync(path.join(__dirname, "Widgets")))
    fs.copyFileSync(path.join(__dirname, "Widgets", file), path.join(widgets, file));
}
function configure(project, target, values) {
  const objects = project.hash.project.objects;
  const list = objects.XCConfigurationList[target.pbxNativeTarget.buildConfigurationList];
  for (const entry of list.buildConfigurations) {
    const config = objects.XCBuildConfiguration[entry.value].buildSettings;
    delete config.INFOPLIST_FILE;
    Object.assign(config, values);
    const release = objects.XCBuildConfiguration[entry.value].name === "Release";
    config.SWIFT_OPTIMIZATION_LEVEL = release ? '"-O"' : '"-Onone"';
    if (!release) config.SWIFT_ACTIVE_COMPILATION_CONDITIONS = '"DEBUG $(inherited)"';
  }
}
// Complications are a WidgetKit extension embedded in the Watch app, not in the iPhone app.
function addWidgets(project, options, watch) {
  const objects = project.hash.project.objects;
  const host = objects.PBXNativeTarget[project.getFirstTarget().uuid];
  const before = host.dependencies.length;
  const target = project.addTarget(
    "T3WatchWidgets",
    "application",
    "T3WatchWidgets",
    options.bundleId + ".watchkitapp.widgets",
  );
  // addTarget makes the iPhone app depend on every new target; this one belongs to the Watch app.
  for (const dependency of host.dependencies.splice(before)) {
    const proxy = objects.PBXTargetDependency[dependency.value].targetProxy;
    delete objects.PBXContainerItemProxy[proxy];
    delete objects.PBXContainerItemProxy[proxy + "_comment"];
    delete objects.PBXTargetDependency[dependency.value];
    delete objects.PBXTargetDependency[dependency.value + "_comment"];
  }
  project.addTargetDependency(watch.uuid, [target.uuid]);
  target.pbxNativeTarget.productType = '"com.apple.product-type.app-extension"';
  const product = target.pbxNativeTarget.productReference;
  Object.assign(objects.PBXFileReference[product], {
    explicitFileType: '"wrapper.app-extension"',
    path: '"T3WatchWidgets.appex"',
  });
  objects.PBXFileReference[product + "_comment"] = "T3WatchWidgets.appex";
  project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", target.uuid);
  project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
  const group = project.addPbxGroup([], "T3WatchWidgets", "T3WatchWidgets");
  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
  for (const file of fs
    .readdirSync(path.join(__dirname, "Widgets"))
    .filter((f) => f.endsWith(".swift")))
    project.addSourceFile(file, { target: target.uuid }, group.uuid);
  configure(project, target, widgetSettings(options));
  const phase = project.addBuildPhase(
    [],
    "PBXCopyFilesBuildPhase",
    "Embed Foundation Extensions",
    watch.uuid,
    "app_extension",
  );
  const buildId = Object.keys(objects.PBXBuildFile).find(
    (key) => objects.PBXBuildFile[key].fileRef === product,
  );
  objects.PBXBuildFile[buildId].settings = { ATTRIBUTES: ["RemoveHeadersOnCopy"] };
  phase.buildPhase.files.push({
    value: buildId,
    comment: "T3WatchWidgets.appex in Embed Foundation Extensions",
  });
}
function addToProject(project, options) {
  const objects = project.hash.project.objects;
  const targets = project.pbxNativeTargetSection();
  if (
    Object.values(targets).some(
      (v) => typeof v === "object" && v.name?.replaceAll('"', "") === "T3Watch",
    )
  )
    return;
  const host = project.getFirstTarget().uuid;
  const target = project.addTarget(
    "T3Watch",
    "application",
    "T3Watch",
    options.bundleId + ".watchkitapp",
  );
  project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", target.uuid);
  project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
  const resources = project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
  const group = project.addPbxGroup([], "T3Watch", "T3Watch");
  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
  for (const file of sourceFiles())
    project.addSourceFile(file, { target: target.uuid }, group.uuid);
  const assets = project.generateUuid();
  objects.PBXFileReference[assets] = {
    isa: "PBXFileReference",
    lastKnownFileType: "folder.assetcatalog",
    path: "Assets.xcassets",
    sourceTree: '"<group>"',
  };
  objects.PBXGroup[group.uuid].children.push({ value: assets, comment: "Assets.xcassets" });
  const assetsBuild = project.generateUuid();
  objects.PBXBuildFile[assetsBuild] = { isa: "PBXBuildFile", fileRef: assets };
  resources.buildPhase.files.push({ value: assetsBuild, comment: "Assets.xcassets in Resources" });
  configure(project, target, settings(options));
  const list = objects.XCConfigurationList[target.pbxNativeTarget.buildConfigurationList];
  for (const entry of list.buildConfigurations) {
    const release = objects.XCBuildConfiguration[entry.value].name === "Release";
    objects.XCBuildConfiguration[entry.value].buildSettings.APS_ENVIRONMENT = release
      ? "production"
      : "development";
  }
  const phase = project.addBuildPhase(
    [],
    "PBXCopyFilesBuildPhase",
    "Embed Watch Content",
    host,
    "watch2_app",
    '"$(CONTENTS_FOLDER_PATH)/Watch"',
  );
  // addTarget already created the product's build file; embed that one.
  const product = target.pbxNativeTarget.productReference;
  const buildId = Object.keys(objects.PBXBuildFile).find(
    (key) => objects.PBXBuildFile[key].fileRef === product,
  );
  objects.PBXBuildFile[buildId].settings = { ATTRIBUTES: ["RemoveHeadersOnCopy"] };
  phase.buildPhase.files.push({ value: buildId, comment: "T3Watch.app in Embed Watch Content" });
  addWidgets(project, options, target);
}
module.exports = { copySources, addToProject };
