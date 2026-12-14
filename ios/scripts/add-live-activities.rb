# Adds Fuel's Live Activities (Dynamic Island) to the Xcode project before the CI build:
#   - FuelLivePlugin.swift and FuelLiveAttributes.swift in the App target
#   - a FuelWidgets widget extension, embedded in the app
# Safe to run more than once.
require 'xcodeproj'

project_path = File.expand_path('../App/App.xcodeproj', __dir__)
project = Xcodeproj::Project.open(project_path)
app = project.targets.find { |t| t.name == 'App' } or abort 'App target not found'
app_group = project.main_group.children.find { |g| g.isa == 'PBXGroup' && (g.path == 'App' || g.name == 'App') } or abort 'App group not found'

def file_ref(group, name)
  group.files.find { |f| f.path == name } || group.new_reference(name)
end

# 1. the plugin and the shared activity types in the app
attrs_ref = file_ref(app_group, 'FuelLiveAttributes.swift')
plugin_ref = file_ref(app_group, 'FuelLivePlugin.swift')
[attrs_ref, plugin_ref].each do |ref|
  app.source_build_phase.add_file_reference(ref, true)
end

# ActivityKit only exists on iOS 16.1+; the app still runs on iOS 15, so link it weakly
app.build_configurations.each do |c|
  flags = Array(c.build_settings['OTHER_LDFLAGS'] || '$(inherited)')
  flags = flags.flat_map { |f| f.split(' ') }
  unless flags.include?('ActivityKit')
    flags += ['-weak_framework', 'ActivityKit']
  end
  c.build_settings['OTHER_LDFLAGS'] = flags
end

# 2. the widget extension
if project.targets.none? { |t| t.name == 'FuelWidgets' }
  widget = project.new_target(:app_extension, 'FuelWidgets', :ios, '16.2', nil, :swift)
  group = project.main_group.children.find { |g| g.isa == 'PBXGroup' && g.path == 'FuelWidgets' } ||
          project.main_group.new_group('FuelWidgets', 'FuelWidgets')
  widget.add_file_references([file_ref(group, 'FuelWidgets.swift'), attrs_ref])
  file_ref(group, 'Info.plist')

  app_settings = app.build_configurations.first.build_settings
  widget.build_configurations.each do |c|
    s = c.build_settings
    s['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.fuel.calorietracker.FuelWidgets'
    s['PRODUCT_NAME'] = '$(TARGET_NAME)'
    s['INFOPLIST_FILE'] = 'FuelWidgets/Info.plist'
    s['GENERATE_INFOPLIST_FILE'] = 'NO'
    s['SWIFT_VERSION'] = '5.0'
    s['IPHONEOS_DEPLOYMENT_TARGET'] = '16.2'
    s['TARGETED_DEVICE_FAMILY'] = app_settings['TARGETED_DEVICE_FAMILY'] || '1,2'
    s['MARKETING_VERSION'] = app_settings['MARKETING_VERSION'] || '1.0'
    s['CURRENT_PROJECT_VERSION'] = app_settings['CURRENT_PROJECT_VERSION'] || '1'
    s['SKIP_INSTALL'] = 'YES'
    s['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
    s['LD_RUNPATH_SEARCH_PATHS'] = ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
    s['CODE_SIGN_STYLE'] = 'Automatic'
    s['SWIFT_EMIT_LOC_STRINGS'] = 'NO'
  end

  app.add_dependency(widget)
  embed = app.copy_files_build_phases.find { |p| p.name == 'Embed Foundation Extensions' } ||
          app.new_copy_files_build_phase('Embed Foundation Extensions')
  embed.symbol_dst_subfolder_spec = :plug_ins
  embed.dst_path = ''
  bf = embed.add_file_reference(widget.product_reference, true)
  bf.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
end

project.save
puts 'Live Activities added: ' + project.targets.map(&:name).join(', ')
