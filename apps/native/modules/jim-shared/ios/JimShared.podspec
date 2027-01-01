Pod::Spec.new do |s|
  s.name           = 'JimShared'
  s.version        = '1.0.0'
  s.summary        = 'The files Jim shares with its extensions'
  s.author         = 'Jim'
  s.homepage       = 'https://github.com/traxon99/jim'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'WidgetKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files   = '**/*.{h,m,swift}'
end
