/* 실행 모드 설정.
 * 로컬 서버(uvicorn) 실행 시: null → /api/* 서버 호출
 * GitHub Pages 빌드 시: build_static.py 가 이 파일을 { dataPath: "data/" } 로 덮어씀 → 브라우저 엔진 사용 */
window.KT_STATIC = null;
