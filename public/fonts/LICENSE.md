# Galmuri11 글꼴 (한글 픽셀 글꼴)

이 폴더의 `Galmuri11.woff2`는 원본 그대로다. 부분만 잘라 내지 않았고, 이름을 바꾸지 않았고, 형식도 바꾸지 않았다(원본이 배포하는 웹 글꼴 파일 그대로).

## 받은 곳

- 저장소: https://github.com/quiple/galmuri
- 고정한 판: 태그 `v2.40.4` = 커밋 `bdb86ae89466a361eb8df861222736b81ff975ef` (GitHub API `git/ref/tags/v2.40.4`로 확인)
- 받은 파일: https://raw.githubusercontent.com/quiple/galmuri/bdb86ae89466a361eb8df861222736b81ff975ef/dist/Galmuri11.woff2
- 크기: 504,736바이트
- SHA-256: `f467d1b10e6b88dfa8399c9f93b38c7643e050abfe4fc15800ac0b000f5a57d6`
- 받은 날, 확인일: 2026-11-22
- 한글 글자 수: 이 파일의 `cmap`(실제 하위 표는 형식 4와 6이고 12는 없다. 도구는 형식 4와 12를 읽으며 모두 BMP 안이다)에서 완성형 한글 11,172자 모두 있음 (`node tools/check-font-coverage.mjs`로 센 값). 원본 README의 4,358자 표기는 Galmuri7에만 해당한다.

## 확인한 사용 조건 (원문은 아래)

- 사용 조건 파일: https://raw.githubusercontent.com/quiple/galmuri/bdb86ae89466a361eb8df861222736b81ff975ef/dist/LICENSE.txt (같은 커밋). 원문 첫 줄들: "This font software is licensed under the SIL Open Font License, Version 1.1."
- 이름 제한(Reserved Font Name): 원문의 저작권 줄 뒤에 Reserved Font Name 지정이 없다. 그래서 이 파일을 원본 그대로 원래 이름으로 싣는 데 이름 문제는 없다.
- 소프트웨어와 함께 싣는 것: 조건 2) "Original or Modified Versions of the Font Software may be bundled, redistributed and/or sold with any software, provided that each copy contains the above copyright notice and this license." 서문도 같은 뜻이다: "The fonts, including any derivative works, can be bundled, embedded, redistributed and/or sold with any software provided that any reserved names are not used by derivative works." 허락 문장: "Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software, to use, study, copy, merge, embed, modify, redistribute, and sell modified and unmodified copies of the Font Software".
- 조건 1) 글꼴 자체를 따로 팔지 않는다. 조건 2) 저작권 줄과 이 사용 조건을 함께 싣는다(이 파일이 그 일을 한다). 조건 5) 같은 조건(OFL)으로만 배포한다.

## 사용 조건 원문 (`dist/LICENSE.txt`, 위 커밋, 글자 그대로)

```text
Copyright (c) 2019–2025 Lee Minseo (quiple@quiple.dev)

This font software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
