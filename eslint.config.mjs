import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'

export default tseslint.config(
  { ignores: ['out/', 'dist/', 'node_modules/', 'tests/fixtures/', '.docs/', '.superpowers/', '.claude/'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  ...vue.configs['flat/essential'],
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.vue']
      }
    },
    rules: {
      // 정의되지 않은 이름은 vue-tsc가 잡는다
      'no-undef': 'off',
      // 인터페이스가 Promise를 요구하는 구현과 가짜 제공사가 await 없이 async를 쓴다. async를 떼면 동기 예외로 바뀐다
      '@typescript-eslint/require-await': 'off',
      // 입력값의 제어 문자를 일부러 검사한다
      'no-control-regex': 'off',
      // 화면 문구의 전각 공백은 의도한 간격이다. 템플릿 글자 밖에서만 잡는다
      'no-irregular-whitespace': 'off',
      'vue/no-irregular-whitespace': ['error', { skipHTMLTextContents: true }],
      // 기능 폴더 안의 컴포넌트는 한 단어 이름을 쓴다(Editor.vue, Sidebar.vue)
      'vue/multi-word-component-names': 'off'
    }
  },
  // expect(mock.method)는 메서드를 호출하지 않고 넘기는 정상 사용이다
  { files: ['tests/**'], rules: { '@typescript-eslint/unbound-method': 'off' } },
  { files: ['**/*.vue'], languageOptions: { parserOptions: { parser: tseslint.parser } } },
  // tsconfig에 없는 파일은 타입 정보 없이 검사한다
  { files: ['**/*.mjs'], ...tseslint.configs.disableTypeChecked }
)
