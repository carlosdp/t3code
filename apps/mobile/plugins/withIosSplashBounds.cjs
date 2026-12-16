"use strict";

const { withMod } = require("expo/config-plugins");

module.exports = function withIosSplashBounds(config) {
  return withMod(config, {
    platform: "ios",
    mod: "splashScreenStoryboard",
    action(cfg) {
      const view = cfg.modResults.document.scenes[0].scene[0].objects[0].viewController[0].view[0];
      const image = view.subviews[0].imageView.find((item) => item.$.image === "SplashScreenLogo");
      // Expo centers the image at its intrinsic size, even in windows smaller than the logo.
      for (const dimension of ["width", "height"]) {
        view.constraints[0].constraint.push({
          $: {
            id: `Wade-Splash-${dimension}`,
            firstItem: image.$.id,
            firstAttribute: dimension,
            relation: "lessThanOrEqual",
            secondItem: view.$.id,
            secondAttribute: dimension,
          },
        });
      }
      return cfg;
    },
  });
};
