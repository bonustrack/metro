Pod::Spec.new do |s|
  s.name           = 'PhonePage'
  s.version        = '1.0.0'
  s.summary        = 'Pictures, touches and limits for the pages of the phone browser'
  s.license        = 'MIT'
  s.author         = 'Metro'
  s.homepage       = 'https://metro.box'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/bonustrack/metro.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
