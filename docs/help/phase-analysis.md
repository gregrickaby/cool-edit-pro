# Phase Analysis

**Analyze > Show Phase Analysis** opens a window that plots the left channel against the right. It stays open while you work, and it follows the cursor, the selection and the play position. It doesn't change the audio unless you draw in the plot.

## Reading the plot

- Each point is one sample: right across, left up. Mono audio, or stereo with both channels the same, draws a line along one diagonal. Out-of-phase channels draw along the other diagonal.
- Wide stereo fills the space between the diagonals.
- The color of each line shows the direction it moves in, or in Spin the level.
- A ruler on the right shows the left axis and one along the bottom the right axis, from -1 to 1, with grid lines at the labelled ticks. They read L and R, or M and S in Mid/Side.
- Drag the grip in the bottom right corner to resize the window. The plot grows, and the controls stay on the bottom row.

## Controls

- **Samples**: how many samples to plot, from 128 to 65536. The block is centered on the cursor, the middle of the selection, or the play position.
- **Normalize**: scales the plot so the loudest sample reaches the edge. Click again to turn it off.
- The mode list:
  - **Left/Right** plots right across and left up.
  - **Mid/Side** plots the side (difference) across and the mid (sum) up.
  - **Spin** turns the plot at 110 turns a second, colored by level.

## The right-click menu

- **Allow Drawing** shows the **Draw** button, after you confirm. Click it again to hide the button.
- **Spin** turns Spin on, or back to the mode you had before.
- **Edit Spin Rate...** sets how many turns a second Spin makes, 1 or more. It starts at 110.

## Drawing

Drawing changes the audio. It works on stereo files only.

1. Right-click the window and pick **Allow Drawing**, then answer **Yes**.
2. Click **Draw** so it stays down.
3. Drag in the plot. Each mouse move writes one sample pair, starting at the cursor. Up is left, across is right, or mid and side in Mid/Side.
4. Let go. The written samples are selected, and Edit > Undo takes back the whole drag.

Drawing stops at the end of the file. It doesn't make the file longer.

## Notes

- With Edit Left or Edit Right on, the other channel reads as silence.
- The settings, the spin rate and Allow Drawing stay until you reload the page. The Draw button starts up, not pressed, each time the window opens.
