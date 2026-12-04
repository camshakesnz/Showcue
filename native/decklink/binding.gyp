{
  "targets": [{
    "target_name": "showcue_decklink",
    "sources": ["src/addon.cc"],
    "include_dirs": ["<!(node -p \"require('node-addon-api').include_dir\")"],
    "defines": ["NAPI_VERSION=8", "NAPI_CPP_EXCEPTIONS"],
    "cflags_cc": ["-std=c++17", "-fexceptions", "-O2"],
    "cflags_cc!": ["-fno-exceptions"],
    "conditions": [
      ["OS=='mac'", {
        "sources": ["sdk/Mac/include/DeckLinkAPIDispatch.cpp"],
        "include_dirs": ["sdk/Mac/include"],
        "libraries": ["-framework CoreFoundation"],
        "xcode_settings": {
          "GCC_ENABLE_CPP_EXCEPTIONS": "YES",
          "CLANG_CXX_LANGUAGE_STANDARD": "c++17",
          "CLANG_CXX_LIBRARY": "libc++",
          "MACOSX_DEPLOYMENT_TARGET": "11.0",
          "GCC_OPTIMIZATION_LEVEL": "2"
        }
      }],
      ["OS=='linux'", {
        "sources": ["sdk/Linux/include/DeckLinkAPIDispatch.cpp"],
        "include_dirs": ["sdk/Linux/include"],
        "libraries": ["-ldl", "-lpthread"]
      }],
      ["OS=='win'", {
        "include_dirs": ["<(INTERMEDIATE_DIR)", "<(module_root_dir)/sdk/Win/include"],
        "libraries": ["ole32.lib", "oleaut32.lib"],
        "msvs_settings": { "VCCLCompilerTool": { "ExceptionHandling": 1, "AdditionalOptions": ["/std:c++17"] } },
        "actions": [{
          "action_name": "midl_decklink",
          "inputs": ["sdk/Win/include/DeckLinkAPI.idl"],
          "outputs": ["<(INTERMEDIATE_DIR)/DeckLinkAPI_h.h", "<(INTERMEDIATE_DIR)/DeckLinkAPI_i.c"],
          "action": ["midl", "/nologo", "/env", "win64", "/I", "<(module_root_dir)/sdk/Win/include", "/h", "DeckLinkAPI_h.h", "/iid", "DeckLinkAPI_i.c", "/tlb", "DeckLinkAPI.tlb", "/out", "<(INTERMEDIATE_DIR)", "<(module_root_dir)/sdk/Win/include/DeckLinkAPI.idl"],
          "process_outputs_as_sources": 1,
          "msvs_cygwin_shell": 0
        }]
      }]
    ]
  }]
}
