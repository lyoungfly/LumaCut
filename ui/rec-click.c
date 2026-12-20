// Build with gcc -Os -s ui/rec-click.c -o ui/rec-click.exe -luser32
// Emit a single byte per left-button press while the selected recording is
// active. No coordinates, key codes, window names or device IDs cross the pipe.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
int main(void) {
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    HANDLE output = GetStdHandle(STD_OUTPUT_HANDLE);
    if (GetFileType(input) != FILE_TYPE_PIPE || GetFileType(output) != FILE_TYPE_PIPE) return 1;
    DWORD last = GetTickCount();
    int active = 0, down = 0;
    while (GetTickCount() - last < 1500) {
        DWORD count;
        if (!PeekNamedPipe(input, NULL, 0, NULL, &count, NULL)) return 0;
        while (count--) {
            char command;
            DWORD got;
            if (!ReadFile(input, &command, 1, &got, NULL) || got != 1) return 0;
            if (command != '0' && command != '1') return 0;
            last = GetTickCount();
            if (command == '1' && !active) down = (GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0;
            active = command == '1';
        }
        if (active) {
            const int pressed = (GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0;
            if (pressed && !down) {
                DWORD sent;
                if (!WriteFile(output, "1", 1, &sent, NULL)) return 0;
            }
            down = pressed;
        }
        Sleep(14);
    }
    return 0;
}
