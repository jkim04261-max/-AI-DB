# Lenovo 노트북 설치 가이드 — Ollama + AnythingLLM Desktop

**[사용자 설치 필요]** 이 문서의 모든 단계는 사용자의 Lenovo Slim 3(AMD Ryzen 5,
RAM 32GB, Radeon 그래픽) 노트북에서 **직접** 실행해야 합니다. 이 세션(클라우드
컨테이너)은 그 노트북에 접근할 수 없어 설치를 대신 실행하거나 설치 성공 여부를
확인할 수 없습니다.

## 지시서 모델명에 대한 중요한 정정

지시서에 적힌 **"Qwen3.5 4B"는 Ollama 모델 라이브러리에 실존이 확인되지
않습니다.** 실제로 존재가 확인된, 비슷한 체급의 모델은 **`qwen2.5:3b-instruct`**
(약 3.09B 파라미터, Apache 2.0이 아닌 별도 Qwen 라이선스)입니다. 아래 가이드는
이 실존 모델 태그를 기준으로 작성했습니다 — 실제로 "Qwen3.5"가 출시돼 있는지는
설치 시점에 `ollama.com/library`에서 "qwen"으로 직접 검색해 한 번 더 확인해
주세요(모델 라이브러리는 계속 갱신되므로).

## 1단계 — Ollama 설치 (Windows)

1. https://ollama.com/download/windows 에서 `OllamaSetup.exe`를 내려받습니다.
2. 실행하면 관리자 권한 없이 사용자 계정에 설치되는 원클릭 설치 방식입니다.
3. Windows SmartScreen이 "알 수 없는 게시자" 경고를 띄울 수 있습니다 — "추가
   정보" → "실행"을 눌러 진행하세요(공식 배포본이라도 코드 서명이 안 돼 있어
   흔히 나타나는 경고입니다).
4. 설치 직후 PATH 인식이 안 될 수 있으니, 설치가 끝나면 **새 터미널(PowerShell)
   창**을 열어 확인하세요:
   ```powershell
   ollama --version
   ```
5. Qwen 모델을 내려받습니다:
   ```powershell
   ollama pull qwen2.5:3b-instruct
   ```
   AMD Radeon 그래픽만 있고 NVIDIA GPU가 없다면 Ollama는 기본적으로 CPU로
   실행됩니다 — RAM 32GB면 3B급 모델은 CPU로도 충분히 돌아가지만, 응답 속도는
   GPU 대비 느립니다(아래 "실행 속도가 느리면" 참고).
6. 정상 작동 확인:
   ```powershell
   ollama run qwen2.5:3b-instruct "안녕, 너는 누구야?"
   ```
   한국어로 응답이 돌아오면 설치 성공입니다.

## 2단계 — AnythingLLM Desktop 설치

1. https://anythingllm.com/desktop 에서 Windows용 설치 파일을 내려받습니다.
2. 무료·오픈소스(MIT 라이선스) 프로그램입니다.
3. 설치 후 첫 실행 시 LLM 공급자 선택 화면이 나옵니다 — **"Ollama"**를
   선택하고, Ollama가 기본으로 쓰는 주소(`http://127.0.0.1:11434`)가 자동
   감지되는지 확인하세요. 자동 감지가 안 되면 이 주소를 직접 입력하세요.

   **주의**: AnythingLLM Desktop은 1.18.0 버전부터 Ollama 연결이 "내장
   엔진"이 아니라 "선택 가능한 외부 연동"으로 바뀌었습니다 — 설치한 버전에
   따라 메뉴 위치가 다를 수 있으니, 설정 화면에서 "LLM Provider" 또는 "AI
   Provider" 메뉴를 찾아 Ollama를 지정해 주세요.
4. 모델로 `qwen2.5:3b-instruct`를 선택합니다.
5. 새 "Workspace"를 만들고, `research/nuri-brain/sample-data/sample-knowledge.jsonl`
   파일(이번에 제공한 비식별 샘플)을 업로드해 지식 검색이 되는지 테스트해보세요.

## 실행 속도가 느리면

- 지시서 2항이 요구한 대로, 더 가벼운 대안을 비교하세요:
  - `qwen2.5:3b-instruct-q4_0`(약 1.8GB, 더 가벼운 양자화) — 품질은 약간
    낮아지지만 속도·메모리 사용량이 줄어듭니다.
  - `qwen2.5:1.5b-instruct` (더 작은 모델, 존재 확인 필요 — 설치 시점에
    `ollama.com/library/qwen2.5/tags`에서 직접 확인하세요)
- CPU 전용 환경에서 3B급 모델은 질문 1건당 수 초~수십 초가 걸릴 수 있습니다 —
  실시간 채팅처럼 즉답을 기대하기보다는, 연구·검증 단계로 접근해주세요.

## 완료 여부를 스스로 확인하는 방법

아래 두 가지가 모두 되면 설치가 완료된 것입니다 — **이 세션은 이것이 실제로
됐는지 확인할 수 없으므로, 사용자가 직접 확인해야 합니다**:

- [ ] PowerShell에서 `ollama run qwen2.5:3b-instruct "..."`로 한국어 응답을 받았다
- [ ] AnythingLLM Desktop의 Workspace에서 `sample-knowledge.jsonl`을 업로드하고,
      그 안의 내용(예: "소방관은 불이 나면 무엇을 가장 먼저 해야 할까요?")을
      질문했을 때 샘플 데이터의 답변과 비슷한 내용이 돌아왔다
