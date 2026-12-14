INSERT INTO groups VALUES
  ('library','loopbox','음악 라이브러리','feat/music-library'),
  ('player','loopbox','플레이어 개선','feat/player');
INSERT INTO spaces(id,projectId,topic,groupId,branch,stage) VALUES
  ('filter','loopbox','트랙 필터 개선','library','feat/track-filter','design'),
  ('stats','loopbox','재생 통계 시각화','library','feat/play-stats','analysis'),
  ('artist','loopbox','아티스트 정보 추가','library','feat/artist-info',NULL),
  ('list','loopbox','트랙 목록 구현','library','feat/track-list','review'),
  ('controls','loopbox','재생 컨트롤 개선','player','feat/player-controls','implementation'),
  ('queue','loopbox','재생 대기열 개선','player','feat/play-queue','analysis'),
  ('login','loopbox','로그인 버그 수정',NULL,'fix/login','implementation');
INSERT INTO tasks VALUES
  ('modal','filter','기존 트랙 모달 구조 분석','analysis',1),
  ('genre','filter','장르별 필터 요구사항 정리','analysis',1),
  ('ui','filter','필터 UI 및 인터랙션 설계','design',0),
  ('code','filter','장르별 트랙 목록 구현','implementation',0),
  ('test','filter','모바일 화면 및 회귀 테스트','review',0);
UPDATE selection SET projectId='loopbox', spaceId='filter';
