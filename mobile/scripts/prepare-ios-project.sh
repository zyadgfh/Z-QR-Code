#!/usr/bin/env bash
# This repository materializes its Xcode project with flutter create. Ensure the
# generated project uses the same minimum iOS version as its Podfile/plugins.
set -euo pipefail
flutter create --platforms=ios --org com.zqrmenu --project-name z_qr_code_mobile .
ruby <<'RUBY'
require 'xcodeproj'
project = Xcodeproj::Project.open('ios/Runner.xcodeproj')
(project.build_configurations + project.targets.flat_map(&:build_configurations)).each do |config|
  config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.5'
end
project.save
RUBY
