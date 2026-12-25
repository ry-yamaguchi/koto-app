#!/bin/zsh
# さくらのAI Engine のモデルの性質を測る（料金のかかる要求を送る）。
#   zsh scripts/measure-models.sh limits [--only 問い,…]
#   zsh scripts/measure-models.sh limits --resume <結果のフォルダの名前>
#   zsh scripts/measure-models.sh basic
# キーは画面に出さず受け取り（read -s）、この台本と測りの本体の環境変数にだけ置く。
# MEASURE_BASE / MEASURE_OUT は試し（127.0.0.1 の偽サーバ）のときだけ使う。
set -u
setopt extendedglob
HERE=${0:A:h}
ROOT=${HERE:h}
MJS=$HERE/measure-models.mjs
unset SAKURA_API_KEY
command -v node >/dev/null || { echo "node が見つかりません。"; exit 1; }

# 見込みだけ・回線の確かめだけ
if (( ${@[(Ie)--cost]} || ${@[(Ie)--net]} )); then
  node $MJS "$@"
  exit $?
fi

node $MJS "$@" --cost
code=$?
(( code == 0 )) || exit $code
# キーを聞く前に回線を見る（キーは使わない）
node $MJS "$@" --net
code=$?
(( code == 0 || code == 3 )) || { echo "始められませんでした（終了コード $code）。AI にそう伝えてください。"; exit $code; }
(( code == 0 )) || { echo "さくらにつながりませんでした。キーはまだ聞いていません。Wi-Fi などの回線を確かめて、もう一度この台本を実行してください。"; exit 3; }

# 今回の結果のフォルダの名前を先に決める
group=${${(M)@:#(limits|basic)}[1]}
if [[ -n ${MEASURE_BASE:-} ]]; then
  [[ -n ${MEASURE_OUT:-} ]] || export MEASURE_OUT=$(mktemp -d)
  out=$MEASURE_OUT
else
  out=$ROOT/docs/measurements
fi
stamp=$(date +%Y-%m-%d-%H%M)
name=$stamp-$group
n=2
while [[ -e $out/$name ]]; do name=$stamp-$group-$n; (( n++ )); done
export MEASURE_RUN_DIR=$out/$name

key=
read -rs 'key?さくらのAI Engine のキーを貼り付けて Return（画面には出ません）: '
echo
key=${${key##[[:space:]]#}%%[[:space:]]#}
[[ -n $key ]] || { echo "キーが空でした。何もしていません。"; exit 1; }
export SAKURA_API_KEY=$key
unset key

# Ctrl+C でも、下の点検と後始末まで進む
trap ':' INT
if command -v caffeinate >/dev/null; then
  caffeinate -i node $MJS "$@"
else
  node $MJS "$@"
fi
code=$?

# 結果にキーの文字が無いかを、zsh の中だけで見る（外のコマンドの引数にキーを載せない）
found=0
for f in $MEASURE_RUN_DIR/**/*(ND.); do
  [[ "$(<$f)" == *"$SAKURA_API_KEY"* ]] && { found=1; break; }
done
unset SAKURA_API_KEY
if (( found )); then
  rm -rf -- $MEASURE_RUN_DIR
  code=2
fi

shown=${MEASURE_RUN_DIR#$ROOT/}
case $code in
  0) echo "終わりました。AI に「終わった」と伝えてください。"
     echo "結果: $shown" ;;
  # 次にすることは本体が出している
  1) [[ -d $MEASURE_RUN_DIR ]] && echo "結果: $shown" ;;
  2) echo "結果にキーの文字が入っていたので、今回の結果のフォルダを消しました。AI にそう伝えてください。" ;;
  3) if [[ $group == limits ]]; then
       echo "途中で回線が切れたので止めました。回線を確かめて、上の1行を実行してください。"
     else
       echo "途中で回線が切れたので止めました。回線を確かめて、もう一度この台本を実行してください。"
     fi
     echo "結果: $shown" ;;
  5) # 続きの回は、本体の文だけ
     (( ${@[(Ie)--resume]} )) || echo "測れなかった問いがあります。上の1行を実行してください。"
     echo "結果: $shown" ;;
  4) echo "要求の回数の上限に達したので止めました。AI にそう伝えてください。"
     echo "結果: $shown" ;;
  *) echo "途中で止まりました（終了コード $code）。AI にそう伝えてください。"
     [[ -d $MEASURE_RUN_DIR ]] && echo "結果: $shown" ;;
esac
exit $code
