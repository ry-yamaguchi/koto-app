import { describe, it, expect } from 'vitest'
import {
  isValidBucketName, sharedBucketName, prefixForProject, resolvePlacement,
  objectKeyFor, teardownPlanFor, publicUrlFor, storageCostNote,
  keepMarkerKey, projectPrefixesFromKeys, foreignKeys, parseListResponse, decodeXmlEntities,
  storageEnvVars, containsSecretEnv, usesDataLayer, writesFilesDirectly, fileWriteLines, consentedBuckets, keepStorageFromDisk,
  moduleKindOf, dataLayerFileFor, moduleKindOfExtension, moduleKindForDataLayer,
  DATA_LAYER_FILE, DATA_LAYER_FILE_CJS,
  type StoragePlacement, type BucketRecordUsers,
} from '../src/shared/objectStorage'
import { storageTeardownDoneLine } from '../src/shared/teardownSupport'

// 2026-08-13。公開したアプリに永続データを持たせる（S-1）。
//
// **課金がバケット単位**なので既定は1つのバケットを共有し、プレフィックスで分ける。
// その結果「共有バケットを消してはいけない」という制約が生まれ、ここが守りになる。
// 消すと**他のプロジェクトのデータが道連れ**で消える。2026-08-06 に別プロジェクトの
// レジストリを削除した事故と、まったく同じ構造である（掟10）。

describe('バケット名の検査', () => {
  // さくらの仕様は先頭が英字（^[a-zA-Z]…）。Koto 既存の NAME_PATTERN は
  // 数字始まりを許すため、そのままではAPIに弾かれる
  it('数字で始まる名前を通さない', () => {
    expect(isValidBucketName('1myapp')).toBe(false)
    expect(isValidBucketName('9')).toBe(false)
  })

  it('英字で始まる小文字の名前を通す', () => {
    expect(isValidBucketName('koto-data-abc')).toBe(true)
    expect(isValidBucketName('abc')).toBe(true)
  })

  // 公開URLに出るので、環境で扱いの揺れる大文字は使わない
  it('大文字を通さない', () => {
    expect(isValidBucketName('Koto-Data')).toBe(false)
  })

  it('短すぎる・長すぎるものを通さない', () => {
    expect(isValidBucketName('ab')).toBe(false)
    expect(isValidBucketName('a' + 'b'.repeat(63))).toBe(false)
  })

  it('末尾のハイフンや連続ハイフンを通さない', () => {
    expect(isValidBucketName('koto-')).toBe(false)
    expect(isValidBucketName('koto--data')).toBe(false)
  })

  it('文字列でないものを通さない', () => {
    expect(isValidBucketName(undefined as unknown as string)).toBe(false)
    expect(isValidBucketName('')).toBe(false)
  })
})

describe('共有バケットの名前', () => {
  it('同じ利用者なら毎回同じ名前になる', () => {
    expect(sharedBucketName('key-abc')).toBe(sharedBucketName('key-abc'))
  })

  it('利用者が違えば違う名前になる（さくら全体で一意にする必要がある）', () => {
    expect(sharedBucketName('key-abc')).not.toBe(sharedBucketName('key-xyz'))
  })

  it('作った名前は必ずバケット名として使える', () => {
    for (const seed of ['key-abc', 'x', '', '日本語のキー', '9999']) {
      expect(isValidBucketName(sharedBucketName(seed))).toBe(true)
    }
  })

  // キーIDが公開URLに出ると、鍵の一部が人目に触れる
  it('seed をそのまま名前に出さない', () => {
    expect(sharedBucketName('SECRETKEY123')).not.toContain('SECRETKEY123')
  })
})

describe('プロジェクトごとの置き場所', () => {
  it('必ず / で終わる（隣のプロジェクトに届かないように）', () => {
    expect(prefixForProject('myapp')).toBe('projects/myapp/')
    expect(prefixForProject('My App')).toMatch(/\/$/)
  })

  it('使えない文字を落とす', () => {
    expect(prefixForProject('My App!')).toBe('projects/my-app/')
    expect(prefixForProject('../etc')).not.toContain('..')
  })

  it('名前が空でも壊れない', () => {
    expect(prefixForProject('')).toBe('projects/default/')
    expect(prefixForProject('!!!')).toBe('projects/default/')
  })

  // projects/my と projects/myapp が混ざらないこと
  it('前方一致で別プロジェクトに被らない', () => {
    expect(prefixForProject('my')).not.toBe(prefixForProject('myapp'))
    expect(prefixForProject('myapp').startsWith(prefixForProject('my'))).toBe(false)
  })
})

describe('共有と専用の切り替え', () => {
  it('既定は共有（費用を増やさない）', () => {
    const p = resolvePlacement({ projectName: 'myapp', sharedBucket: 'koto-data-x' })
    expect(p).toEqual({ bucket: 'koto-data-x', prefix: 'projects/myapp/', shared: true })
  })

  it('専用にするとバケットが分かれ、プレフィックスは無くなる', () => {
    const p = resolvePlacement({ projectName: 'myapp', mode: 'dedicated', sharedBucket: 'koto-data-x' })
    expect(p.shared).toBe(false)
    // 専用でもプレフィックスは使う（Koto の場所を明確にし、利用者のデータを巻き込まないため）
    expect(p.prefix).toBe('projects/myapp/')
    expect(p.bucket).not.toBe('koto-data-x')
    expect(isValidBucketName(p.bucket)).toBe(true)
  })
})

describe('オブジェクトのキー（プレフィックスの外へ出さない）', () => {
  const PRE = 'projects/myapp/'

  it('普通のパスは繋がる', () => {
    expect(objectKeyFor(PRE, 'data/posts.json')).toBe('projects/myapp/data/posts.json')
    expect(objectKeyFor(PRE, '/data/posts.json')).toBe('projects/myapp/data/posts.json')
  })

  // ここを許すと、共有バケットで他プロジェクトのデータを読み書きできる
  it('上位へ抜けるパスを拒む', () => {
    expect(objectKeyFor(PRE, '../other/secrets.json')).toBeNull()
    expect(objectKeyFor(PRE, 'a/../../other/x')).toBeNull()
    expect(objectKeyFor(PRE, '..')).toBeNull()
  })

  it('空・ヌル文字・URL を拒む', () => {
    expect(objectKeyFor(PRE, '')).toBeNull()
    expect(objectKeyFor(PRE, '/')).toBeNull()
    expect(objectKeyFor(PRE, 'a\0b')).toBeNull()
    expect(objectKeyFor(PRE, 'https://example.com/x')).toBeNull()
  })

  // 区切りが無いと projects/myappOTHER のような隣に届く
  it('プレフィックスが / で終わっていなければ拒む', () => {
    expect(objectKeyFor('projects/myapp', 'x.json')).toBeNull()
  })

  it('専用バケット（プレフィックス無し）でも使える', () => {
    expect(objectKeyFor('', 'posts.json')).toBe('posts.json')
  })
})

/** 記録を読んだ結果、ほかに使っているプロジェクトはいなかった（既存の試験は、キーの一覧だけで決まる判断を見る）。 */
const NONE: BucketRecordUsers = { known: true, users: [], samePrefix: [], samePrefixUnread: [], samePrefixChecked: true }

describe('破棄で何を消すか（★いちばん危ない判断）', () => {
  const shared: StoragePlacement = { bucket: 'koto-data-x', prefix: 'projects/myapp/', shared: true }
  const dedicated: StoragePlacement = { bucket: 'koto-myapp', prefix: 'projects/myapp/', shared: false }
  const MINE = ['projects/myapp/.koto-keep', 'projects/myapp/data/posts.json']
  const OTHERS = ['projects/other/.koto-keep', 'projects/another/.koto-keep']

  // ★ Ryosuke 指摘（2026-08-13）。利用者が自分でファイルを置いていることがある。
  // それを Koto が消しては絶対にいけない
  it('Koto が作ったのではないファイルがあれば、バケットを消さない', () => {
    const t = teardownPlanFor(shared, [...MINE, 'わたしの大事な資料.pdf'], NONE)
    expect(t.deleteBucket).toBe(false)
    expect(t.keptReasons).toEqual({ ownFiles: true, usedByOthers: false })
  })

  it('専用バケットでも、利用者のファイルがあれば消さない', () => {
    const t = teardownPlanFor(dedicated, [...MINE, 'backup/2026.zip'], NONE)
    expect(t.deleteBucket).toBe(false)
  })

  // 既存のバケットを利用者が指定した場合、中身は全部「利用者のもの」になる
  it('Koto の場所の外しか無いバケットは消さない', () => {
    expect(teardownPlanFor(dedicated, ['a.txt', 'b/c.txt'], NONE).deleteBucket).toBe(false)
  })

  it('ほかに使っているプロジェクトがあれば、共有バケットは消さない', () => {
    const t = teardownPlanFor(shared, [...MINE, ...OTHERS], NONE)
    expect(t.deleteBucket).toBe(false)
    expect(t.deletePrefix).toBe('projects/myapp/')
    expect(t.keptReasons).toEqual({ ownFiles: false, usedByOthers: true })
  })

  // 誰も使っていない共有バケットを残すと、月495円がかかり続ける
  it('自分だけなら、共有バケットも消せる', () => {
    const t = teardownPlanFor(shared, MINE, NONE)
    expect(t.deleteBucket).toBe(true)
    expect(t.note).toContain('課金')
  })

  it('専用バケットは、Koto の分だけなら消してよい', () => {
    const t = teardownPlanFor(dedicated, MINE, NONE)
    expect(t.deleteBucket).toBe(true)
    expect(t.note).toContain('保存場所も削除しました') // データを削除したことは、行の前半（storageTeardownDoneLine）が言う
    expect(storageTeardownDoneLine('koto-x', t.note)).toBe('保存場所『koto-x』のデータを削除しました — 保存場所も削除しました。月額の課金も止まります。')
  })

  // 「利用者のデータあり」は「ほかのプロジェクトあり」より優先して伝える
  it('利用者のファイルの判定を、ほかのプロジェクトより先に見る', () => {
    const t = teardownPlanFor(shared, [...MINE, ...OTHERS, 'メモ.txt'], NONE)
    expect(t.deleteBucket).toBe(false)
    expect(t.keptReasons).toEqual({ ownFiles: true, usedByOthers: true })
  })

  // 残す回の note は「保存場所は残します。」だけ（2026-10-19 検分）。理由・月額・次の操作は、結果の黄色の文が1か所で言う。
  // 緑の ✅ の行にも言うと、同じことを2回言い、しかも食い違った（ほかのプロジェクトも使う保存場所に、緑の行だけが「削除してください」と言っていた）。
  it('★★★ 残す回の note は短い1文。理由・月額・「削除してください」を言わない（利用者のファイルだけ・ほかのプロジェクトだけ・両方の3通りとも同じ）', () => {
    const NOTE = '保存場所は残します。'
    for (const keys of [[...MINE, 'わたしの大事な資料.pdf'], [...MINE, ...OTHERS], [...MINE, ...OTHERS, 'メモ.txt']]) {
      for (const p of [shared, dedicated]) {
        const t = teardownPlanFor(p, keys, NONE)
        expect(t.deleteBucket).toBe(false)
        expect(t.note, `${p.bucket} ${keys.length}件`).toBe(NOTE)
      }
    }
  })

  // 結果の警告が「後で消す場合は削除して」と言ってよいかを決める材料（2026-10-19・双子）。残さない回（バケットごと消す）には付かない。
  it('★★★ 残す理由の事実を返す: 利用者のファイル／ほかのプロジェクトが使っている／両方。バケットごと消す回は付けない', () => {
    expect(teardownPlanFor(shared, [...MINE, 'わたしの大事な資料.pdf'], NONE).keptReasons).toEqual({ ownFiles: true, usedByOthers: false })
    expect(teardownPlanFor(dedicated, [...MINE, 'backup/2026.zip'], NONE).keptReasons).toEqual({ ownFiles: true, usedByOthers: false })
    expect(teardownPlanFor(shared, [...MINE, ...OTHERS], NONE).keptReasons).toEqual({ ownFiles: false, usedByOthers: true })
    // 判断（バケットを残す）は利用者のファイルが先でも、事実は両方を返す
    expect(teardownPlanFor(shared, [...MINE, ...OTHERS, 'メモ.txt'], NONE).keptReasons).toEqual({ ownFiles: true, usedByOthers: true })
    for (const p of [shared, dedicated]) expect(teardownPlanFor(p, MINE, NONE).keptReasons, p.bucket).toBeUndefined()
    expect(teardownPlanFor(shared, [], NONE).keptReasons).toBeUndefined()
  })

  it('どの場合も、このプロジェクトのデータは消す', () => {
    for (const keys of [MINE, [...MINE, ...OTHERS], [...MINE, 'x.txt'], []]) {
      expect(teardownPlanFor(shared, keys, NONE).deletePrefix).toBe('projects/myapp/')
    }
  })

  it('説明に Markdown 記法を混ぜない', () => {
    for (const keys of [MINE, [...MINE, ...OTHERS], [...MINE, 'x.txt']]) {
      for (const p of [shared, dedicated]) {
        expect(teardownPlanFor(p, keys, NONE).note).not.toMatch(/\*\*|__|`/)
      }
    }
  })

  // ── ほかのプロジェクトの記録（2026-10-21 実機: 一覧に出ない利用者を、別のプロジェクトの削除がバケットごと消した）──────────
  describe('★★★ ほかのプロジェクトの記録から分かった利用者', () => {
    const NOTE = '保存場所は残します。'
    const USED: BucketRecordUsers = { known: true, users: ['rc1-shared'], samePrefix: [], samePrefixUnread: [], samePrefixChecked: true }
    const UNKNOWN: BucketRecordUsers = { known: false, samePrefix: [], samePrefixUnread: [], samePrefixChecked: true } // 確かめ自体はできた（.sakuraide.json だけ読めない兄弟など。複製はいない）

    it('★★★ 実機の再現: キーには自分の prefix しか無いが、記録に使っているプロジェクトがいれば、バケットを消さない（このプロジェクトの prefix だけ消す）', () => {
      for (const p of [shared, dedicated]) {
        const t = teardownPlanFor(p, MINE, USED)
        expect(t.deleteBucket, p.bucket).toBe(false)
        expect(t.deletePrefix).toBe('projects/myapp/')
        expect(t.keptReasons).toEqual({ ownFiles: false, usedByOthers: true })
        expect(t.note).toBe(NOTE)
      }
    })

    it('★★★ 記録を読めなかった（わからない）なら、バケットを消さない。「ほかのプロジェクトも使っている」とは言わない（使っているとは確かめていない）', () => {
      for (const p of [shared, dedicated]) {
        const t = teardownPlanFor(p, MINE, UNKNOWN)
        expect(t.deleteBucket, p.bucket).toBe(false)
        expect(t.deletePrefix).toBe('projects/myapp/')
        expect(t.keptReasons).toEqual({ ownFiles: false, usedByOthers: false })
        expect(t.note).toBe(NOTE)
      }
    })

    it('★★★ 記録の利用者を渡し忘れても（undefined）、わからない扱い＝消さない（渡し忘れが「いない」に倒れない）', () => {
      for (const p of [shared, dedicated]) {
        const t = (teardownPlanFor as any)(p, MINE)
        expect(t.deleteBucket, p.bucket).toBe(false)
        expect(t.keptReasons).toEqual({ ownFiles: false, usedByOthers: false })
      }
    })

    it('記録に利用者がいて、利用者のファイルもある → 両方の事実を返す。記録に利用者がいて、キーにもいる → 使われている', () => {
      expect(teardownPlanFor(shared, [...MINE, 'メモ.txt'], USED).keptReasons).toEqual({ ownFiles: true, usedByOthers: true })
      expect(teardownPlanFor(shared, [...MINE, ...OTHERS], USED).keptReasons).toEqual({ ownFiles: false, usedByOthers: true })
      // わからないが、利用者のファイルがある → ファイルの事実だけ（使っているとは言わない）
      expect(teardownPlanFor(shared, [...MINE, 'メモ.txt'], UNKNOWN).keptReasons).toEqual({ ownFiles: true, usedByOthers: false })
    })

    it('★ キーに別のプロジェクトがいれば、記録が「わからない」でも「使っている」と言える（キーで確かめた）', () => {
      const t = teardownPlanFor(shared, [...MINE, ...OTHERS], UNKNOWN)
      expect(t.deleteBucket).toBe(false)
      expect(t.keptReasons).toEqual({ ownFiles: false, usedByOthers: true })
    })

    it('記録も読めて誰もいないと確かめられた回だけ、バケットごと消す（共有・専用とも）', () => {
      expect(teardownPlanFor(shared, MINE, NONE).deleteBucket).toBe(true)
      expect(teardownPlanFor(dedicated, MINE, NONE).deleteBucket).toBe(true)
    })

    // 緑の行は「✅ 保存場所『X』のデータを削除しました — {note}」。消した回の note は過去形で事実を言う
    // （以前は共有の枝が「あわせて削除できます」と、実際は消したのに提案の形で言っていた）
    it('★★ バケットごと消した回の note は、消したことを過去形で言い、勧める形（できます・します）にしない', () => {
      const s = teardownPlanFor(shared, MINE, NONE)
      const d = teardownPlanFor(dedicated, MINE, NONE)
      expect(s.note).toBe('保存場所も削除しました。月額の課金も止まります。')
      expect(d.note).toBe('保存場所も削除しました。月額の課金も止まります。')
      for (const t of [s, d]) expect(t.note).not.toMatch(/削除できます|削除します|ほかにありません/)
    })
  })
})

describe('Koto の場所の外にあるもの', () => {
  it('projects/ の外だけを拾う', () => {
    expect(foreignKeys(['projects/a/x', 'readme.txt', 'backup/y.zip']))
      .toEqual(['readme.txt', 'backup/y.zip'])
  })

  it('空文字は数えない', () => {
    expect(foreignKeys(['', 'projects/a/x'])).toEqual([])
    expect(foreignKeys(undefined as unknown as string[])).toEqual([])
  })

  // projectsData/ のような紛らわしい名前を「Koto のもの」と誤認しない
  it('前方一致の紛れに引っかからない', () => {
    expect(foreignKeys(['projectsData/x'])).toEqual(['projectsData/x'])
  })
})

describe('「まだ何も書いていないプロジェクト」を見落とさない', () => {
  // 一覧に出るのはオブジェクトが1つ以上あるプレフィックスだけ。用意しただけで
  // 何も書いていないプロジェクトは見えず、巻き込んで消してしまう
  it('用意した時点で目印を置く', () => {
    expect(keepMarkerKey('projects/myapp/')).toBe('projects/myapp/.koto-keep')
  })

  // ── 目印が「効く」ことを、判断そのもので固定する（2026-09-24）──────────────
  // 名前を作る純関数のテストだけでは、**目印を置き忘れても落ちない**。
  // 実際に守られるのは teardownPlanFor の判断なので、そこを対で固定する。
  it('★ 目印があれば、ほかのプロジェクトを破棄してもバケットは残る', () => {
    const plan = teardownPlanFor(
      { bucket: 'b', prefix: 'projects/b/', shared: true } as any,
      [keepMarkerKey('projects/a/'), 'projects/b/x.json'], NONE)
    expect(plan.deleteBucket).toBe(false)
  })

  it('★（対） 目印が無いと、用意しただけのプロジェクトを巻き込んでバケットごと消える', () => {
    const plan = teardownPlanFor(
      { bucket: 'b', prefix: 'projects/b/', shared: true } as any,
      ['projects/b/x.json'], NONE, // A は用意しただけ＝一覧に出てこない（記録にも誰もいないと確かめられたときだけ、巻き込んで消える）
    )
    expect(plan.deleteBucket).toBe(true)
  })

  it('一覧のキーからプロジェクトのプレフィックスを取り出す', () => {
    expect(projectPrefixesFromKeys([
      'projects/myapp/data/posts.json',
      'projects/myapp/.koto-keep',
      'projects/other/.koto-keep',
    ])).toEqual(['projects/myapp/', 'projects/other/'])
  })

  // 人が手で置いたものを「プロジェクト」と数えると、消せるはずのバケットが残り続ける
  it('決まりに合わないキーは数えない', () => {
    expect(projectPrefixesFromKeys(['README.txt', 'projects/', 'foo/bar/baz'])).toEqual([])
  })

  it('空でも壊れない', () => {
    expect(projectPrefixesFromKeys([])).toEqual([])
    expect(projectPrefixesFromKeys(undefined as unknown as string[])).toEqual([])
  })
})

describe('公開URL', () => {
  it('組み立てられる', () => {
    expect(publicUrlFor('s3.isk01.sakurastorage.jp', 'b', 'projects/myapp/x.json'))
      .toBe('https://s3.isk01.sakurastorage.jp/b/projects/myapp/x.json')
  })

  it('エンドポイントに http:// が付いていても正しくなる', () => {
    expect(publicUrlFor('https://s3.isk01.sakurastorage.jp/', 'b', 'x'))
      .toBe('https://s3.isk01.sakurastorage.jp/b/x')
  })
})

describe('費用の説明', () => {
  // W-61（2026-09-27 決定）: 「専用」側は「新しいプロジェクトは、公開のとき専用の保存場所を
  // 作れます（1つ月額495円（税込）・作る前に金額を確認）」に直した（「いま作って課金」に
  // 読めていたのを、作る前に金額を確認できる書き方にした）。
  it('専用は月額の費用がかかると言う', () => {
    expect(storageCostNote('dedicated', 495)).toContain('495')
    expect(storageCostNote('dedicated', 495)).toContain('月額495円（税込）')
    expect(storageCostNote('dedicated', 495)).toContain('作る前に確認')
  })

  // 共有の弱点（アクセスキーが漏れると他プロジェクトのデータにアクセスできてしまう）を隠さない
  it('共有は費用が増えないことと、その弱点の両方を言う', () => {
    const s = storageCostNote('shared', 495)
    expect(s).toContain('追加の費用はかかりません')
    expect(s).toContain('アクセスキーが漏れると')
    expect(s).toContain('ほかのプロジェクトのデータにもアクセスできてしまいます')
    // 0.6.21（作者の決定 2026-10-01）: 「鍵」は「アクセスキー」に揃えた。直す前の言い方は戻さない
    expect(s).not.toContain('鍵')
  })

  it('Markdown 記法を混ぜない', () => {
    for (const m of ['shared', 'dedicated'] as const) {
      expect(storageCostNote(m, 495)).not.toMatch(/\*\*|__|`/)
    }
  })
})

describe('一覧の応答を読む（読み違えると利用者のデータを消す）', () => {
  const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>${body}</ListBucketResult>`

  it('キーを取り出す', () => {
    const r = parseListResponse(xml('<Contents><Key>projects/a/x.json</Key></Contents><Contents><Key>readme.txt</Key></Contents>'))
    expect(r.keys).toEqual(['projects/a/x.json', 'readme.txt'])
  })

  // ここを見落とすと「他に何も無い」と誤判断してバケットごと消す
  it('途中で打ち切られていることを見落とさない', () => {
    const r = parseListResponse(xml('<IsTruncated>true</IsTruncated><NextContinuationToken>abc123</NextContinuationToken><Contents><Key>a</Key></Contents>'))
    expect(r.truncated).toBe(true)
    expect(r.nextToken).toBe('abc123')
  })

  it('打ち切られていなければ続きは無い', () => {
    const r = parseListResponse(xml('<IsTruncated>false</IsTruncated><Contents><Key>a</Key></Contents>'))
    expect(r.truncated).toBe(false)
    expect(r.nextToken).toBeNull()
  })

  it('空の応答でも壊れない', () => {
    expect(parseListResponse(xml(''))).toEqual({ keys: [], truncated: false, nextToken: null })
    expect(parseListResponse('')).toEqual({ keys: [], truncated: false, nextToken: null })
    expect(parseListResponse(undefined as unknown as string).keys).toEqual([])
  })

  it('実体参照を含むキーを正しく戻す', () => {
    const r = parseListResponse(xml('<Contents><Key>projects/a/a&amp;b.json</Key></Contents>'))
    expect(r.keys).toEqual(['projects/a/a&b.json'])
  })

  // &amp;lt; が < になってしまうと、別のキーに化ける
  it('二重解釈しない', () => {
    expect(decodeXmlEntities('a&amp;lt;b')).toBe('a&lt;b')
  })
})

describe('公開したアプリへ渡す環境変数', () => {
  const base = { bucket: 'koto-data-x', prefix: 'projects/myapp/', s3Endpoint: 's3.isk01.sakurastorage.jp', region: 'jp-north-1', accessKey: 'AKIAEXAMPLE' }

  it('アプリが読む値をすべて渡す', () => {
    const names = storageEnvVars(base).map(v => v.name)
    expect(names).toEqual([
      'KOTO_STORAGE_BUCKET', 'KOTO_STORAGE_ENDPOINT', 'KOTO_STORAGE_REGION',
      'KOTO_STORAGE_PREFIX', 'KOTO_STORAGE_ACCESS_KEY',
    ])
  })

  // ★ ここにシークレットが混ざると env.json に平文で保存され、
  //    GitHub保存や公開の経路に乗ってしまう
  it('シークレットを含めない', () => {
    expect(containsSecretEnv(storageEnvVars(base))).toBe(false)
    expect(storageEnvVars(base).some(v => /secret/i.test(v.name))).toBe(false)
  })

  it('エンドポイントは https:// を付けて正規化する', () => {
    expect(storageEnvVars({ ...base, s3Endpoint: 'https://s3.isk01.sakurastorage.jp/' })
      .find(v => v.name === 'KOTO_STORAGE_ENDPOINT')?.value)
      .toBe('https://s3.isk01.sakurastorage.jp')
  })

  it('秘密の混入を検出できる', () => {
    expect(containsSecretEnv([{ name: 'KOTO_STORAGE_SECRET_KEY', value: 'x' }])).toBe(true)
    expect(containsSecretEnv([{ name: 'my_secret', value: 'x' }])).toBe(true)
    expect(containsSecretEnv([])).toBe(false)
    expect(containsSecretEnv(undefined as unknown as { name: string; value: string }[])).toBe(false)
  })
})

describe('データ層を使っているかの検出', () => {
  it('import / require / 動的 import を拾う', () => {
    expect(usesDataLayer("import { save } from './koto-data.js'")).toBe(true)
    expect(usesDataLayer("import {save} from '../koto-data'")).toBe(true)
    expect(usesDataLayer("const d = require('./koto-data.js')")).toBe(true)
    expect(usesDataLayer("const d = await import('./koto-data.js')")).toBe(true)
  })

  it('関係ないコードを拾わない', () => {
    expect(usesDataLayer("import fs from 'node:fs'")).toBe(false)
    expect(usesDataLayer('// koto-data のことを書いただけのコメント')).toBe(false)
    expect(usesDataLayer('')).toBe(false)
    expect(usesDataLayer(undefined as unknown as string)).toBe(false)
  })
})

describe('自分でファイルに保存していないかの検出（静かに壊れる形）', () => {
  it('書き込みを拾う', () => {
    expect(writesFilesDirectly("import fs from 'node:fs'\nfs.writeFileSync('d.json', x)")).toBe(true)
    expect(writesFilesDirectly("await fs.promises.writeFile('d.json', x)")).toBe(true)
    expect(writesFilesDirectly("fs.appendFile('log.txt', x)")).toBe(true)
    expect(writesFilesDirectly("open('data.json', 'w')")).toBe(true)
  })

  // 読み取りは普通のこと。止めすぎない
  it('読み取りだけなら拾わない', () => {
    expect(writesFilesDirectly("import fs from 'node:fs'\nfs.readFileSync('config.json')")).toBe(false)
    expect(writesFilesDirectly("open('data.json', 'r')")).toBe(false)
    expect(writesFilesDirectly('')).toBe(false)
  })
})

// ── どこに書いているか（2026-09-23 実機の事故）──────────────────────────
// 「データが消えます。AI に書き直してもらってください」と出したあと、AI が
// **ファイルを読まずに「書き直しは完了しています」と答えた**（実際には1文字も
// 変わっておらず、書き込みは 66行目に残っていた）。Koto は場所を知っているのに
// AI へ渡していなかった。**行番号を渡せる**ようにして、この行き止まりを断つ。
describe('ファイルへの書き込みが何行目にあるか', () => {
  it('1件を拾う。**行番号は1始まり**', () => {
    const src = "import fs from 'node:fs'\nconst x = 1\nfs.writeFileSync('d.json', x)\n"
    expect(fileWriteLines(src)).toEqual([3])
  })

  it('複数件を、出てくる順に拾う', () => {
    const src = [
      "import fs from 'node:fs'",      // 1
      "fs.writeFileSync('a.json', x)", // 2
      'const y = 2',                   // 3
      "fs.appendFile('log.txt', y)",   // 4
    ].join('\n')
    expect(fileWriteLines(src)).toEqual([2, 4])
  })

  it('Python の open(..., "w") も行で拾う', () => {
    expect(fileWriteLines("x = 1\nopen('data.json', 'w')")).toEqual([2])
  })

  // ── 改行をまたぐ形（2026-09-23 検分）────────────────────────────────
  // 行ごとに当てる作りにしたとき、**整形でごく普通に現れる形**を取りこぼしていた。
  // 見つからなければ「⚠️ データが消えてしまいます」も「🔎 書き直せたか確かめる」も
  // 出ないまま公開され、再公開のたびに利用者の入力が消える。**開始行で拾う**
  it('複数行に分かれた Python の open(..., "w") を、開始行で拾う', () => {
    const src = 'x = 1\nwith open(\n    "data.json", "w"\n) as f:\n    f.write(x)\n'
    expect(fileWriteLines(src)).toEqual([2])
  })

  // 引数の途中で折り返す形。**条件から改行を締め出すと、ここで取りこぼす**
  it('引数が改行で折り返された open(..., "w") も拾う', () => {
    expect(fileWriteLines('open("data.json",\n    "w")')).toEqual([1])
  })

  it('改行を挟んだ fs.writeFileSync（require で読み込む形）も拾う', () => {
    const src = "const fs = require('fs')\nfs\n  .writeFileSync(p, d)\n"
    expect(fileWriteLines(src)).toEqual([2])
  })

  it('書き込みが無ければ空', () => {
    expect(fileWriteLines("import fs from 'node:fs'\nfs.readFileSync('config.json')")).toEqual([])
    expect(fileWriteLines("open('data.json', 'r')")).toEqual([])
  })

  it('壊れた入力でも落ちない', () => {
    expect(fileWriteLines('')).toEqual([])
    expect(fileWriteLines(null as unknown as string)).toEqual([])
    expect(fileWriteLines(undefined as unknown as string)).toEqual([])
  })

  // **判定の条件は1か所だけ**（掟10）。片方だけ直すと、画面が「危ない」と
  // 言いながら場所を1つも示せない、という食い違いが生まれる
  it('writesFilesDirectly と同じ条件で動く', () => {
    const cases = [
      "import fs from 'node:fs'\nfs.writeFileSync('d.json', x)",
      "await fs.promises.writeFile('d.json', x)",
      "fs.appendFile('log.txt', x)",
      "open('data.json', 'w')",
      // **改行をまたぐ形も、両方で同じ答えになること**（片方だけ直すと食い違う）
      'with open(\n    "data.json", "w"\n) as f:\n',
      "const fs = require('fs')\nfs\n  .writeFileSync(p, d)\n",
      "import fs from 'node:fs'\nfs.readFileSync('config.json')",
      "open('data.json', 'r')",
      '',
    ]
    for (const src of cases) {
      expect(fileWriteLines(src).length > 0).toBe(writesFilesDirectly(src))
    }
  })
})

// ── 費用の同意（2026-08-14 発覚）─────────────────────────────────────
// `defaultSpec` は長らく、**すべてのプロジェクトの env.json** に
// `{ bucket: '<名前>-data' }` を書いていた。apply に保存場所の操作が繋がって
// いない間は無害だったが、繋いだ瞬間に「公開しただけで月額495円のバケットが
// できる」に変わる。**費用は同意したときにだけ発生してよい。**
describe('同意していない保存場所は用意しない', () => {
  it('consentedAt が無いものは対象外（古い env.json はここで止まる）', () => {
    expect(consentedBuckets([{ bucket: 'myapp-data' }])).toEqual([])
  })

  it('consentedAt があるものだけを返す', () => {
    const list = [
      { bucket: 'old-data' },
      { bucket: 'koto-data-x', prefix: 'projects/x/', shared: true, consentedAt: '2026-08-14T00:00:00.000Z' },
    ]
    expect(consentedBuckets(list).map(b => b.bucket)).toEqual(['koto-data-x'])
  })

  it('空文字や空白だけの consentedAt は同意とみなさない', () => {
    expect(consentedBuckets([{ bucket: 'b', consentedAt: '' }])).toEqual([])
    expect(consentedBuckets([{ bucket: 'b', consentedAt: '   ' }])).toEqual([])
  })

  it('文字列でない consentedAt は同意とみなさない（壊れた env.json で課金しない）', () => {
    expect(consentedBuckets([{ bucket: 'b', consentedAt: true as any }])).toEqual([])
    expect(consentedBuckets([{ bucket: 'b', consentedAt: 1 as any }])).toEqual([])
  })

  it('バケット名が無いものは、同意があっても対象外', () => {
    expect(consentedBuckets([{ bucket: '', consentedAt: '2026-08-14' }])).toEqual([])
    expect(consentedBuckets([{ consentedAt: '2026-08-14' } as any])).toEqual([])
  })

  it('未定義・null でも落ちない', () => {
    expect(consentedBuckets(undefined)).toEqual([])
    expect(consentedBuckets(null)).toEqual([])
    expect(consentedBuckets([])).toEqual([])
  })

  it('元の配列を書き換えない（判断は読むだけ）', () => {
    const list = [{ bucket: 'b', consentedAt: '2026-08-14' }]
    consentedBuckets(list)
    expect(list).toEqual([{ bucket: 'b', consentedAt: '2026-08-14' }])
  })
})

// ── 画面からの上書きで記録を消させない（2026-08-14 実機で発覚）─────────────
// ③公開の画面は env.json を丸ごと書き戻す。その材料は**画面を開いた時点の写し**なので、
// 開いたあとに保存場所を用意しても入っていない。次にキーを選んだ瞬間に記録が消え、
// 公開しても鍵も環境変数も渡らない。**課金だけが残る、いちばん悪い形。**
describe('保存場所の記録を、古い写しで消させない', () => {
  const CONSENTED = { bucket: 'koto-data-x', prefix: 'projects/x/', shared: true, consentedAt: '2026-08-14T00:00:00.000Z' }

  it('★ 画面の写しが空でも、ディスクの記録を残す（これが実機で起きた）', () => {
    const incoming = { name: 'x', persistence: { objectStorage: [] } }
    const disk = { persistence: { objectStorage: [CONSENTED] } }
    expect(keepStorageFromDisk(incoming, disk).persistence.objectStorage).toEqual([CONSENTED])
  })

  it('保存場所以外は、画面の写しをそのまま通す', () => {
    const incoming = { name: 'x', auth: { keyId: 'k1' }, persistence: { objectStorage: [] } }
    const out = keepStorageFromDisk(incoming, { persistence: { objectStorage: [CONSENTED] } })
    expect(out.name).toBe('x')
    expect(out.auth).toEqual({ keyId: 'k1' })
  })

  it('ディスクに記録が無ければ、画面の写しのまま', () => {
    const incoming = { persistence: { objectStorage: [] } }
    expect(keepStorageFromDisk(incoming, { persistence: { objectStorage: [] } })).toEqual(incoming)
    expect(keepStorageFromDisk(incoming, null)).toEqual(incoming)
    expect(keepStorageFromDisk(incoming, undefined)).toEqual(incoming)
  })

  it('同意していない記録は残さない（古い env.json の既定値を蘇らせない）', () => {
    const incoming = { persistence: { objectStorage: [] } }
    const disk = { persistence: { objectStorage: [{ bucket: 'myapp-data' }] } }
    expect(keepStorageFromDisk(incoming, disk).persistence.objectStorage).toEqual([])
  })

  it('元のオブジェクトを書き換えない', () => {
    const incoming = { persistence: { objectStorage: [] } }
    keepStorageFromDisk(incoming, { persistence: { objectStorage: [CONSENTED] } })
    expect(incoming.persistence.objectStorage).toEqual([])
  })
})

// ── アプリの形の見分け（2026-09-23 実機・利用者のアプリが起動しなくなった）──
//
// koto-data は import を使う形（koto-data.js）でしか用意していなかった。
// require で動いているアプリにそれを読み込ませようとして、AI は package.json に
// `"type": "module"` を足した。その結果、**アプリ全体が require を使えなくなり、
// 起動しなくなった**（ReferenceError: require is not defined in ES module scope）。
//
// いまは「アプリの形に合う方を置く」。見分けはこの純関数1か所だけ（掟10）。
// **迷ったら require 側に倒す。** Node の既定がそうであり、倒し間違えても
// 「読み込めない」で済む。逆に import 側へ倒すと、アプリを作り変えさせてしまう。

describe('アプリの形（import か require か）の見分け', () => {
  it('"type": "module" なら import のアプリ', () => {
    expect(moduleKindOf('{"type":"module"}')).toBe('esm')
    expect(moduleKindOf('{ "name": "app", "type": "module", "version": "1.0.0" }')).toBe('esm')
  })

  it('type が無ければ require のアプリ', () => {
    expect(moduleKindOf('{"name":"app"}')).toBe('cjs')
    expect(moduleKindOf('{}')).toBe('cjs')
  })

  it('"type": "commonjs" と書いてあれば require のアプリ', () => {
    expect(moduleKindOf('{"type":"commonjs"}')).toBe('cjs')
  })

  // ★ package.json が無いアプリ（Node は .js を require として扱う）
  it('package.json が無ければ require のアプリ', () => {
    expect(moduleKindOf(null)).toBe('cjs')
    expect(moduleKindOf(undefined)).toBe('cjs')
    expect(moduleKindOf('')).toBe('cjs')
    expect(moduleKindOf('   ')).toBe('cjs')
  })

  // ★ 壊れた JSON を「import が使える」と読まない（推測しない）
  it('壊れた package.json は require のアプリとして扱う', () => {
    expect(moduleKindOf('{"type": "module"')).toBe('cjs')
    expect(moduleKindOf('not json at all')).toBe('cjs')
    expect(moduleKindOf('null')).toBe('cjs')
    expect(moduleKindOf('[]')).toBe('cjs')
    expect(moduleKindOf('"module"')).toBe('cjs')
  })

  it('置くファイルの名前は、形から一意に決まる', () => {
    expect(dataLayerFileFor('esm')).toBe(DATA_LAYER_FILE)
    expect(dataLayerFileFor('esm')).toBe('koto-data.js')
    expect(dataLayerFileFor('cjs')).toBe(DATA_LAYER_FILE_CJS)
    expect(dataLayerFileFor('cjs')).toBe('koto-data.cjs')
  })
})

// ── 拡張子と、近い順の package.json（2026-09-23 検分）──────────────────
// Node の決まりは package.json の type だけではない:
//   (1) `.mjs` は常に import・`.cjs` は常に require（type より強い）
//   (2) package.json が無ければ**親へ遡って**いちばん近いものを見る
// これを見ずに「公開の根の1枚」だけで決めると、require を使えないファイルに
// require を勧めて `ReferenceError: require is not defined` で起動しなくなる。
describe('データ層の形を、拡張子と近い順の package.json で決める', () => {
  it('.mjs は import、.cjs は require（拡張子だけで決まる）', () => {
    expect(moduleKindOfExtension('server.mjs')).toBe('esm')
    expect(moduleKindOfExtension('public/app.CJS')).toBe('cjs')
  })

  it('.js / 拡張子なしでは決まらない（null）', () => {
    expect(moduleKindOfExtension('server.js')).toBeNull()
    expect(moduleKindOfExtension('Makefile')).toBeNull()
    expect(moduleKindOfExtension('')).toBeNull()
  })

  // ★ 拡張子が package.json より強い
  it('server.mjs があれば、type の無い package.json でも import', () => {
    expect(moduleKindForDataLayer({
      targets: ['server.mjs'],
      packageJsonTexts: ['{"name":"app"}'],
    })).toBe('esm')
  })

  it('server.cjs があれば、"type": "module" でも require', () => {
    expect(moduleKindForDataLayer({
      targets: ['server.cjs'],
      packageJsonTexts: ['{"type":"module"}'],
    })).toBe('cjs')
  })

  // ★ 割れたら推測しない（どちらに倒しても片方が壊れる）
  it('.mjs と .cjs が混ざるときは拡張子で決めず、package.json へ落とす', () => {
    expect(moduleKindForDataLayer({
      targets: ['a.mjs', 'b.cjs'],
      packageJsonTexts: ['{"type":"module"}'],
    })).toBe('esm')
    expect(moduleKindForDataLayer({
      targets: ['a.mjs', 'b.cjs'],
      packageJsonTexts: ['{"name":"app"}'],
    })).toBe('cjs')
  })

  // ★ 近いほうが勝つ。**type が無くても、見つかった時点で決まる**（Node と同じ）
  it('近い順に見て、最初に見つかった package.json で決める', () => {
    expect(moduleKindForDataLayer({
      targets: ['server.js'],
      packageJsonTexts: [null, '{"type":"module"}'],
    })).toBe('esm')
    expect(moduleKindForDataLayer({
      targets: ['server.js'],
      packageJsonTexts: ['{"name":"inner"}', '{"type":"module"}'],
    })).toBe('cjs')
  })

  // ★ 1枚も無ければ require 側（Node の既定）
  it('package.json が1枚も無ければ require のアプリ', () => {
    expect(moduleKindForDataLayer({ targets: ['server.js'], packageJsonTexts: [null, null] })).toBe('cjs')
    expect(moduleKindForDataLayer({})).toBe('cjs')
  })
})

// ★ require のアプリは koto-data.cjs を読み込む。これを「使っていない」と
//   判定すると、画面が「保存が見つかりません」と嘘をつく
describe('koto-data を使っているかの判定（.cjs も拾う）', () => {
  it('require(\'./koto-data.cjs\') を使っていると判定する', () => {
    expect(usesDataLayer("const { save } = require('./koto-data.cjs')")).toBe(true)
    expect(usesDataLayer('const d = require("../lib/koto-data.cjs")')).toBe(true)
  })

  it('import の形も、これまでどおり拾う', () => {
    expect(usesDataLayer("import { save } from './koto-data.js'")).toBe(true)
    expect(usesDataLayer("import { save } from './koto-data'")).toBe(true)
    expect(usesDataLayer("const { save } = require('./koto-data.js')")).toBe(true)
    expect(usesDataLayer("const m = await import('./koto-data.cjs')")).toBe(true)
  })

  it('関係のないファイルは拾わない', () => {
    expect(usesDataLayer("import fs from 'node:fs'")).toBe(false)
    expect(usesDataLayer("require('./koto-data-helper.ts')")).toBe(false)
  })
})
