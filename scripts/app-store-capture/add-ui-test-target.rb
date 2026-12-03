#!/usr/bin/env ruby
require 'xcodeproj'
require 'fileutils'

root = File.expand_path('../..', __dir__)
project_path = File.join(root, 'apps/mobile/ios/App/App.xcodeproj')
project = Xcodeproj::Project.open(project_path)
app = project.targets.find { |target| target.name == 'App' }
abort('Generated Capacitor App target was not found.') unless app
abort('Capture target already exists; use a freshly generated project.') if project.targets.any? { |target| target.name == 'CaptureUITests' }

target = project.new_target(:ui_test_bundle, 'CaptureUITests', :ios, '15.0', nil, :swift)
source = project.main_group.new_file(File.join(__dir__, 'CaptureUITests.swift'))
target.add_file_references([source])
target.add_dependency(app)
target.build_configurations.each do |configuration|
  configuration.build_settings.merge!({
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.bullebrowser.mobile.captureUITests',
    'PRODUCT_NAME' => '$(TARGET_NAME)',
    'SWIFT_VERSION' => '5.0',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'TEST_TARGET_NAME' => 'App',
    'TARGETED_DEVICE_FAMILY' => '1,2',
    'CODE_SIGNING_ALLOWED' => 'NO',
    'CODE_SIGNING_REQUIRED' => 'NO',
    'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO'
  })
end
project.save

scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(app)
scheme.add_build_target(target)
scheme.add_test_target(target)
scheme.set_launch_target(app)
scheme.test_action.build_configuration = 'Debug'
scheme.test_action.code_coverage_enabled = false
scheme.save_as(project_path, 'AppStoreCapture', true)
puts 'Added an isolated UI-test target to the generated project only.'
