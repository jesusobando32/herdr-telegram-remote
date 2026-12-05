import argparse
import asyncio
import sys


async def run(text: str, voice: str, output: str):
    import edge_tts

    communicate = edge_tts.Communicate(text, voice)
    await communicate.save(output)


def main():
    parser = argparse.ArgumentParser(description="Edge-TTS synthesis for Herdr Telegram Remote")
    parser.add_argument("--text", required=True)
    parser.add_argument("--voice", default="es-ES-AlvaroNeural")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    try:
        asyncio.run(run(args.text, args.voice, args.output))
    except Exception as exc:
        sys.stderr.write(f"edge-tts error: {exc}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
